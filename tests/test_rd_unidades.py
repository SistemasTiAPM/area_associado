"""RD Station e fila de ligações — unidades sem banco e sem rede (Onda 3, rodada 2; ADR-0027).

Cobre: validadores do `Settings`, o corpo da conversão (allowlist de campos, nada de
CPF nem `available_for_mailing`), o cliente real contra um transporte simulado (token
em memória, renovação única no 401, refresh token trocado, limite 429 com pausa,
redirect recusado, corpo grande), a classificação de erros, o ajuste dos campos ao
tipo da conta e o texto da fila de ligações.
"""

from __future__ import annotations

import json

import httpx
import pytest
from pydantic import ValidationError

from app.integracoes import rdstation
from app.integracoes.rdstation import RdError, montar_conversao

CID = "1538029d-dbde-f111-84e8-7ced8db12239"
EMAIL = "contato.teste@example.org"
CAMPOS = {"cf_apm_contactid": CID, "cf_apm_categoria": "Efetivo", "cf_apm_suprimir_ofertas": True,
          "cf_apm_cancelamento_pedido": False, "cf_apm_canal_preferido": None}
CREDENCIAIS = {"RD_MODE": "real", "RD_CLIENT_ID": "c" * 24, "RD_CLIENT_SECRET": "s" * 32, "RD_REFRESH_TOKEN": "r" * 32}


# ------------------------------------------------------------------ Settings
def _build(monkeypatch, **over):
    for k, v in over.items():
        monkeypatch.setenv(k, v)
    from app.config import Settings

    return Settings()


def test_rd_nasce_desligado_e_stub_so_em_development_e_test(monkeypatch):
    assert _build(monkeypatch).rd_mode == "desligado"
    assert _build(monkeypatch, RD_MODE="STUB ").rd_mode == "stub"  # APP_ENV=test
    with pytest.raises(ValidationError, match="RD_MODE=stub"):
        _build(monkeypatch, APP_ENV="staging", RD_MODE="stub")
    with pytest.raises(ValidationError, match="RD_MODE inválido"):
        _build(monkeypatch, RD_MODE="producao")
    # Desligado continua valendo em staging: a virada não depende do RD (P-46).
    assert _build(monkeypatch, APP_ENV="staging", RD_MODE="desligado").rd_mode == "desligado"


def test_rd_real_exige_as_tres_credenciais(monkeypatch):
    for faltando in ("RD_CLIENT_ID", "RD_CLIENT_SECRET", "RD_REFRESH_TOKEN"):
        env = {k: v for k, v in CREDENCIAIS.items() if k != faltando}
        monkeypatch.delenv(faltando, raising=False)
        with pytest.raises(ValidationError, match=faltando):
            _build(monkeypatch, **env)
    with pytest.raises(ValidationError, match="RD_REFRESH_TOKEN"):
        _build(monkeypatch, **{**CREDENCIAIS, "RD_REFRESH_TOKEN": " " + "r" * 32})
    s = _build(monkeypatch, APP_ENV="staging", **CREDENCIAIS)
    assert s.rd_mode == "real" and s.rd_tags_lista == ("minha-apm",)


def test_rd_tags_timeout_e_horarios(monkeypatch):
    assert _build(monkeypatch, RD_TAGS=" Minha-APM, associado ,").rd_tags_lista == ("minha-apm", "associado")
    assert _build(monkeypatch, RD_TAGS="").rd_tags_lista == ()
    for invalido in ({"RD_TAGS": "tag com espaço"}, {"RD_TAGS": "a,b,c,d,e,f"}, {"RD_TIMEOUT": "1"},
                     {"RD_TIMEOUT": "120"}, {"JOBS_INTERVALO_RD": "5"}, {"JOBS_LIGACOES_HORA": "24"}):
        with pytest.raises(ValidationError):
            _build(monkeypatch, **invalido)
        for chave in invalido:
            monkeypatch.delenv(chave)
    assert _build(monkeypatch, JOBS_LIGACOES_HORA="7").jobs_ligacoes_hora == 7


# ------------------------------------------------------------------- payload
def test_conversao_leva_so_a_allowlist_e_a_chave_da_apm():
    corpo = montar_conversao("minha_apm_a04", "  Contato.Teste@Example.org ", CAMPOS, ["minha-apm", "Inválida!"])
    assert corpo["event_type"] == "CONVERSION" and corpo["event_family"] == "CDP"
    assert corpo["payload"] == {
        "conversion_identifier": "minha_apm_a04", "email": EMAIL, "cf_apm_contactid": CID,
        "cf_apm_categoria": "Efetivo", "cf_apm_suprimir_ofertas": True, "cf_apm_cancelamento_pedido": False,
        "tags": ["minha-apm"],
    }
    # Nada além disso: sem nome, telefone, CPF ou o interruptor de e-mail do RD.
    assert set(corpo["payload"]) <= {"conversion_identifier", "email", "tags", *rdstation.CAMPOS_PERMITIDOS}
    assert "available_for_mailing" not in rdstation.CAMPOS_PERMITIDOS


@pytest.mark.parametrize("identificador,email,campos,detalhe", [
    ("minha_apm_a04", EMAIL, {**CAMPOS, "available_for_mailing": False}, "available_for_mailing"),
    ("minha_apm_a04", EMAIL, {**CAMPOS, "name": "Fulano"}, "name"),
    ("minha_apm_a04", EMAIL, {**CAMPOS, "cf_cpf": "12345678909"}, "cf_cpf"),
    ("minha_apm_a04", EMAIL, {**CAMPOS, "cf_apm_categoria": "123.456.789-09"}, "cf_apm_categoria"),
    ("minha_apm_a04", EMAIL, {**CAMPOS, "cf_apm_categoria": "x" * 121}, "cf_apm_categoria"),
    ("minha_apm_a04", EMAIL, {**CAMPOS, "cf_apm_categoria": ["Efetivo"]}, "cf_apm_categoria"),
    ("minha_apm_a04", EMAIL, {"cf_apm_categoria": "Efetivo"}, "cf_apm_contactid"),
    ("minha_apm_a04", EMAIL, {**CAMPOS, "cf_apm_contactid": "nao-e-guid"}, "cf_apm_contactid"),
    ("minha_apm_a04", "sem-arroba", CAMPOS, "email"),
    ("Minha APM!", EMAIL, CAMPOS, "conversion_identifier"),
])
def test_conversao_recusa_o_que_a_area_nao_pode_mandar(identificador, email, campos, detalhe):
    with pytest.raises(RdError) as erro:
        montar_conversao(identificador, email, campos)
    assert erro.value.codigo == "conteudo_recusado" and erro.value.detalhe == detalhe
    # O valor recusado nunca vai para a exceção (ela pode parar em log).
    assert "12345678909" not in str(erro.value) and "123.456" not in (erro.value.detalhe or "")


# -------------------------------------------------------------- cliente real
def _cliente(monkeypatch, rotas):
    from app.config import get_settings

    for k, v in CREDENCIAIS.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()
    chamadas: list[httpx.Request] = []

    def tratar(req: httpx.Request) -> httpx.Response:
        chamadas.append(req)
        return rotas(req, len(chamadas))

    return rdstation.ClienteRdReal(transporte=httpx.MockTransport(tratar)), chamadas


def _token(refresh: str = "r" * 32, access: str = "acesso-1") -> httpx.Response:
    return httpx.Response(200, json={"access_token": access, "expires_in": 86400, "refresh_token": refresh})


def test_cliente_renova_o_token_em_memoria_e_envia_a_conversao_com_bearer(monkeypatch):
    def rotas(req, n):
        if req.url.path == "/auth/token":
            return _token()
        return httpx.Response(200, json={"event_uuid": "5408c5a3-4711-4f2e-8d0b-13407a3e30f3"})

    cliente, chamadas = _cliente(monkeypatch, rotas)
    assert cliente.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS) == "5408c5a3-4711-4f2e-8d0b-13407a3e30f3"
    assert cliente.enviar_conversao("minha_apm_a06", EMAIL, CAMPOS) == "5408c5a3-4711-4f2e-8d0b-13407a3e30f3"
    token, evento, segundo = chamadas
    assert str(token.url) == "https://api.rd.services/auth/token" and token.method == "POST"
    assert json.loads(token.content) == {"client_id": "c" * 24, "client_secret": "s" * 32, "refresh_token": "r" * 32}
    assert str(evento.url) == "https://api.rd.services/platform/events?event_type=conversion"
    assert evento.headers["authorization"] == "Bearer acesso-1"
    assert json.loads(evento.content)["payload"]["cf_apm_contactid"] == CID
    assert segundo.url.path == "/platform/events"  # token reaproveitado: uma renovação só
    assert cliente.consumir_troca_de_refresh_token() is False


def test_cliente_renova_uma_vez_no_401_e_avisa_quando_o_refresh_token_muda(monkeypatch):
    def rotas(req, n):
        if req.url.path == "/auth/token":
            return _token(refresh="novo" * 8, access=f"acesso-{n}")
        if req.headers["authorization"] == "Bearer acesso-1":
            return httpx.Response(401, json={"errors": {"error_type": "UNAUTHORIZED", "error_message": "Invalid token"}})
        return httpx.Response(200, json={"event_uuid": "abc-123"})

    cliente, chamadas = _cliente(monkeypatch, rotas)
    assert cliente.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS) == "abc-123"
    assert [c.url.path for c in chamadas] == ["/auth/token", "/platform/events", "/auth/token", "/platform/events"]
    # A segunda renovação já usa o refresh token novo (vale na memória do processo)…
    assert json.loads(chamadas[2].content)["refresh_token"] == "novo" * 8
    # …e o cliente levanta a bandeira UMA vez, para o job avisar o operador.
    assert cliente.consumir_troca_de_refresh_token() is True
    assert cliente.consumir_troca_de_refresh_token() is False


def test_cliente_401_persistente_e_credencial_recusada(monkeypatch):
    def rotas(req, n):
        if req.url.path == "/auth/token":
            return _token()
        return httpx.Response(401, json={"errors": {"error_type": "UNAUTHORIZED", "error_message": "Invalid token"}})

    cliente, chamadas = _cliente(monkeypatch, rotas)
    with pytest.raises(RdError) as erro:
        cliente.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS)
    assert erro.value.codigo == "credencial" and erro.value.detalhe == "unauthorized" and len(chamadas) == 4

    def recusa(req, n):
        return httpx.Response(401, json={"error_type": "INVALID_REFRESH_TOKEN",
                                         "error_message": "The provided refresh token is invalid or was revoked."})

    cliente, chamadas = _cliente(monkeypatch, recusa)
    with pytest.raises(RdError) as erro:
        cliente.campos_da_conta()
    assert erro.value.codigo == "credencial" and erro.value.detalhe == "invalid_refresh_token"
    assert "revoked" not in str(erro.value) and len(chamadas) == 1  # texto do RD nunca sobe


def test_cliente_429_pausa_o_processo_pelo_tempo_do_rd(monkeypatch):
    def rotas(req, n):
        if req.url.path == "/auth/token":
            return _token()
        return httpx.Response(429, json={"error": "Too Many Requests", "max": 120, "usage": 121,
                                         "remaining_time": 43067})

    cliente, chamadas = _cliente(monkeypatch, rotas)
    with pytest.raises(RdError) as erro:
        cliente.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS)
    assert erro.value.codigo == "limite_taxa" and erro.value.retry_after == 44  # 43.067 s arredondado para cima
    feitas = len(chamadas)
    with pytest.raises(RdError) as erro:
        cliente.campos_da_conta()
    assert erro.value.codigo == "limite_taxa" and len(chamadas) == feitas  # nem chamou: está em pausa


@pytest.mark.parametrize("resposta,codigo,detalhe", [
    (httpx.Response(400, json={"errors": [{"error_type": "INVALID_OPTION", "error_message": "Must be one of…",
                                           "path": "$.event_type"}]}), "entrada_invalida", "invalid_option"),
    (httpx.Response(422, json={"errors": {"error_type": "INVALID_FORMAT"}}), "entrada_invalida", "invalid_format"),
    (httpx.Response(404, json={"errors": {"error_type": "RESOURCE_NOT_FOUND"}}), "nao_encontrado", "resource_not_found"),
    (httpx.Response(403, json={}), "credencial", None),
    (httpx.Response(302, headers={"Location": "https://exemplo.invalid/"}), "fonte_indisponivel", None),
    (httpx.Response(503, text="<html>fora</html>"), "fonte_indisponivel", None),
    (httpx.Response(200, content=b"x" * (300 * 1024)), "fonte_indisponivel", None),
])
def test_cliente_classifica_as_respostas_sem_repetir_o_texto_do_rd(monkeypatch, resposta, codigo, detalhe):
    def rotas(req, n):
        return _token() if req.url.path == "/auth/token" else resposta

    cliente, chamadas = _cliente(monkeypatch, rotas)
    with pytest.raises(RdError) as erro:
        cliente.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS)
    assert erro.value.codigo == codigo and erro.value.detalhe == detalhe
    assert len(chamadas) == 2  # nunca segue redirect nem repete por conta própria


def test_cliente_falha_de_rede_e_fonte_indisponivel(monkeypatch):
    def rotas(req, n):
        if req.url.path == "/auth/token":
            return _token()
        raise httpx.ReadTimeout("tempo esgotado", request=req)

    cliente, _ = _cliente(monkeypatch, rotas)
    with pytest.raises(RdError) as erro:
        cliente.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS)
    assert erro.value.codigo == "fonte_indisponivel"

    def sem_token(req, n):
        raise httpx.ConnectError("sem rota", request=req)

    cliente, _ = _cliente(monkeypatch, sem_token)
    with pytest.raises(RdError) as erro:
        cliente.campos_da_conta()
    assert erro.value.codigo == "fonte_indisponivel"


def test_cliente_le_so_campos_personalizados_e_o_tipo(monkeypatch):
    def rotas(req, n):
        if req.url.path == "/auth/token":
            return _token()
        assert req.method == "GET" and req.url.path == "/platform/contacts/fields"
        return httpx.Response(200, json={"fields": [
            {"api_identifier": "cf_apm_contactid", "custom_field": True, "data_type": "STRING"},
            {"api_identifier": "cf_apm_suprimir_ofertas", "custom_field": True, "data_type": "BOOLEAN"},
            {"api_identifier": "cf_esquisito", "custom_field": True, "data_type": "tipo novo"},
            {"api_identifier": "email", "custom_field": False, "data_type": "STRING"},
            {"api_identifier": "CF_MAIUSCULO", "data_type": "STRING"}, "lixo", {"sem": "identificador"},
        ]})

    cliente, _ = _cliente(monkeypatch, rotas)
    assert cliente.campos_da_conta() == {"cf_apm_contactid": "STRING", "cf_apm_suprimir_ofertas": "BOOLEAN",
                                         "cf_esquisito": "STRING"}


def test_fabrica_desligada_recusa_e_stub_valida_como_o_real(monkeypatch):
    from app.config import get_settings
    from app.integracoes.rdstation_stub import ClienteRdStub

    rdstation.redefinir_rd(None)
    with pytest.raises(RdError) as erro:
        rdstation.obter_rd()
    assert erro.value.codigo == "desligado"
    monkeypatch.setenv("RD_MODE", "stub")
    get_settings.cache_clear()
    try:
        stub = rdstation.obter_rd()
        assert isinstance(stub, ClienteRdStub) and rdstation.obter_rd() is stub
        primeiro = stub.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS)
        assert primeiro and stub.conversoes[0]["tags"] == ["minha-apm"]
        with pytest.raises(RdError):
            stub.enviar_conversao("minha_apm_a04", EMAIL, {**CAMPOS, "available_for_mailing": True})
        stub.falhas.append(RdError("limite_taxa", 429, retry_after=5))
        with pytest.raises(RdError):
            stub.enviar_conversao("minha_apm_a04", EMAIL, CAMPOS)
        assert len(stub.conversoes) == 1 and set(stub.campos_da_conta()) == set(rdstation.CAMPOS_PERMITIDOS)
    finally:
        rdstation.redefinir_rd(None)


# ------------------------------------------------------------------ política
def test_classificacao_dos_erros_do_rd():
    from app.jobs.politica import PERMANENTE, SISTEMICO, TRANSITORIO, classificar_rd

    for codigo in ("entrada_invalida", "nao_encontrado", "conteudo_recusado"):
        assert classificar_rd(RdError(codigo)).classe == PERMANENTE
    for codigo in ("credencial", "limite_taxa", "desligado", "campo_chave_ausente"):
        assert classificar_rd(RdError(codigo)).classe == SISTEMICO
    falha = classificar_rd(RdError("fonte_indisponivel"))
    assert falha.classe == TRANSITORIO and falha.codigo == "fonte_indisponivel"


def test_campos_sao_ajustados_ao_que_a_conta_tem():
    from app.jobs.rd import IDENTIFICADORES, ajustar_a_conta

    campos = {"cf_apm_contactid": CID, "cf_apm_categoria": "Efetivo", "cf_apm_canal_preferido": None,
              "cf_apm_cancelamento_pedido": True, "cf_apm_suprimir_ofertas": False}
    conta = {"cf_apm_contactid": "STRING", "cf_apm_cancelamento_pedido": "STRING", "cf_apm_suprimir_ofertas": "BOOLEAN",
             "cf_apm_canal_preferido": "STRING"}
    # Campo que a conta não tem (categoria) e valor vazio saem; booleano em campo de texto vira sim/nao.
    assert ajustar_a_conta(campos, conta) == {"cf_apm_contactid": CID, "cf_apm_cancelamento_pedido": "sim",
                                              "cf_apm_suprimir_ofertas": False}
    assert ajustar_a_conta({"cf_apm_categoria": "Efetivo"}, {"cf_apm_categoria": "BOOLEAN"}) == {}
    assert IDENTIFICADORES["A04"] == "minha_apm_a04" and len(IDENTIFICADORES) == 20


# ---------------------------------------------------------- fila de ligações
def test_texto_da_fila_de_ligacoes_identifica_sem_telefone_nem_texto_do_associado():
    from app.integracoes import email as email_mod

    assunto, corpo = email_mod.texto_fila_ligacoes("27/11/2026", [
        {"motivo": "cancelamento_conversa", "nome": "CONTATO DE TESTE", "num_contato": "000123",
         "tipo": "Cancelamento da associação", "protocolo": "CAS-286631-X8D7T1", "desde": "26/11/2026", "novo": "sim"},
        {"motivo": "sem_retorno_2", "nome": None, "num_contato": None, "tipo": "Dúvida\r\nBcc: x@y.z",
         "protocolo": None, "desde": "20/11/2026", "novo": None},
    ])
    assert assunto == "Minha APM: fila de ligações de 27/11/2026 (2)"
    assert "1. Pediu cancelamento e aceitou conversar (novo)" in corpo and "CAS-286631-X8D7T1" in corpo
    assert "2. Solicitação sem retorno pela segunda vez\n" in corpo and "ainda sem protocolo" in corpo
    assert "Associado: não informado" in corpo
    assert "\r" not in corpo and "Dúvida Bcc: x@y.z" in corpo  # uma linha por campo: sem injeção de cabeçalho
    for proibido in ("@example", "(11)", "CPF:"):
        assert proibido not in corpo


# ------------------------------------------------------------------ check_rd
def test_check_rd_nao_imprime_segredo_e_falha_sem_o_campo_chave(monkeypatch, capsys):
    from app.config import get_settings
    from app.integracoes.rdstation_stub import ClienteRdStub
    from scripts import check_rd

    rdstation.redefinir_rd(None)
    assert check_rd.main() == 0 and "desligada" in capsys.readouterr().out  # RD_MODE=desligado: nada a verificar

    for k, v in {**CREDENCIAIS, "RD_MODE": "stub"}.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()
    stub = ClienteRdStub()
    del stub.campos["cf_apm_categoria"]
    stub.refresh_mudou = True
    rdstation.redefinir_rd(stub)
    try:
        assert check_rd.main() == 0
        saida = capsys.readouterr()
        assert "ok      cf_apm_contactid (STRING)" in saida.out and "resultado   : conforme" in saida.out
        assert "aviso   cf_apm_categoria não existe na conta" in saida.out
        assert "refresh token NOVO" in saida.err
        for segredo in CREDENCIAIS.values():
            if len(segredo) > 8:
                assert segredo not in saida.out + saida.err

        del stub.campos["cf_apm_contactid"]
        assert check_rd.main() == 1 and "FALTA   cf_apm_contactid" in capsys.readouterr().err
        stub.falhas.append(RdError("credencial", 401))
        assert check_rd.main() == 1
        erro = capsys.readouterr().err
        assert "FALHA: credencial (HTTP 401)" in erro and "RD_REFRESH_TOKEN no .env.jobs" in erro
    finally:
        rdstation.redefinir_rd(None)
