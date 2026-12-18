"""Atlas de anatomia — apontamento de erro, unidades sem banco (ADR-0029, ADR-0031; `sql/020`, `sql/021`).

Cobre: normalização do comentário, validação do domínio, a rota
`POST /api/v1/atlas/apontamentos` (ordem sessão → CSRF → flag → limite; contrato
de erro; limite por contagem), o catálogo de `evento_uso` das ações do atlas e a
seção de apontamentos na exportação do titular. O banco é um substituto em
memória que responde só aos dois comandos do domínio; a prova com MySQL real
está em `tests/test_atlas_integracao.py`.
"""

from __future__ import annotations

import contextlib
import json
import re
import time
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy.exc import OperationalError, ProgrammingError

from app import uso
from app.dominio import atlas, limites_negocio, titular

RAIZ = Path(__file__).resolve().parents[1]
CID = "1538029d-dbde-f111-84e8-7ced8db12239"
OUTRO_CID = "7a1f0c52-3b9e-4d67-8f21-0c5d9e4b6a10"
VERSAO = "0123456789abcdef"
ROTA = "/api/v1/atlas/apontamentos"


# ------------------------------------------------------------- comentário
@pytest.mark.parametrize("bruto,esperado", [
    (None, None),
    ("", None),
    ("   \n\t ", None),
    ("  O nome  está   trocado.  ", "O nome está trocado."),
    ("linha 1\r\nlinha 2\rlinha 3", "linha 1\nlinha 2\nlinha 3"),
    ("a\n\n\n\nb", "a\n\nb"),
    ("x" * 500, "x" * 500),
])
def test_comentario_e_aparado_normalizado_e_vazio_vira_none(bruto, esperado):
    assert atlas.normalizar_comentario(bruto) == esperado


@pytest.mark.parametrize("bruto", [
    "x" * 501,                       # longo
    "com \x00 nulo",                 # controle
    "com \x1b[31m escape",
    "invisível ‮ bidi",
    "<b>negrito</b>",                # marcação
    "meu CPF é 123.456.789-09",      # CPF nunca entra na área (ADR-0014)
    "12345678909",
    42,
])
def test_comentario_recusa_controle_marcacao_cpf_e_tamanho(bruto):
    with pytest.raises(ValueError) as erro:
        atlas.normalizar_comentario(bruto)
    # O valor recebido nunca volta na mensagem (contrato de erro).
    assert str(bruto) not in str(erro.value)


# ---------------------------------------------------------------- domínio
class _BancoFalso:
    """Responde só à contagem e à gravação de `app/dominio/atlas.py`."""

    def __init__(self) -> None:
        self.linhas: list[dict] = []
        self.travas: list[str] = []
        self.falha: Exception | None = None

    @contextlib.contextmanager
    def sessao(self):
        yield self

    def execute(self, sql, parametros=None):
        if self.falha is not None:
            raise self.falha
        if sql is atlas._SQL_CONTAR:
            recentes = [linha for linha in self.linhas
                        if linha["c"] == parametros["c"] and linha["agora"] > parametros["desde"]]
            repetidos = sum(1 for linha in recentes
                            if (linha["corpo"], linha["e"], linha["t"]) == (
                                parametros["corpo"], parametros["e"], parametros["t"]))
            contagem = SimpleNamespace(total=len(recentes), repetidos=repetidos)
            return SimpleNamespace(one=lambda: contagem)
        if sql is atlas._SQL_INSERIR:
            self.linhas.append(dict(parametros))
            return SimpleNamespace(lastrowid=len(self.linhas))
        raise AssertionError(f"SQL inesperado: {sql}")


@pytest.fixture
def banco(monkeypatch):
    falso = _BancoFalso()
    monkeypatch.setattr(atlas, "_sessao", falso.sessao)
    monkeypatch.setattr(limites_negocio, "bloquear_associado", lambda db, cid: falso.travas.append(cid) or True)
    return falso


def _apontar(**extra):
    campos = dict(contact_id=CID, sub_hash="a" * 64, estrutura="FMA24474", tipo="nome", comentario=None,
                  versao=VERSAO)
    return atlas.apontar(**{**campos, **extra})


def test_dominio_grava_depois_de_travar_o_associado_e_devolve_o_id(banco):
    assert _apontar(comentario="  Fêmur  direito, não esquerdo. ", request_id="b" * 16) == 1
    assert banco.travas == [CID]  # ADR-0020: contagem e gravação com a linha do associado travada
    [linha] = banco.linhas
    assert linha["c"] == CID and linha["e"] == "FMA24474" and linha["t"] == "nome" and linha["versao"] == VERSAO
    assert linha["corpo"] == "m"  # sem o corpo, vale o masculino (o cliente anterior ao feminino não o envia)
    assert linha["comentario"] == "Fêmur direito, não esquerdo." and linha["request_id"] == "b" * 16
    assert linha["sub_hash"] == "a" * 64 and isinstance(linha["agora"], datetime) and linha["agora"].tzinfo is None


@pytest.mark.parametrize("extra,campo", [
    ({"estrutura": "fma24474"}, "estrutura"),
    ({"estrutura": "FMA"}, "estrutura"),
    ({"estrutura": "FMA12345678"}, "estrutura"),
    ({"estrutura": "FMA24474 OR 1=1"}, "estrutura"),
    ({"estrutura": None}, "estrutura"),
    ({"estrutura": "UBERON0000995"}, "estrutura"),                    # UBERON só existe no corpo feminino
    ({"estrutura": "UBERON0000995", "corpo": "m"}, "estrutura"),
    ({"estrutura": "UBERON995", "corpo": "f"}, "estrutura"),          # UBERON tem 7 dígitos
    ({"estrutura": "UBERON00009950", "corpo": "f"}, "estrutura"),
    ({"estrutura": "uberon0000995", "corpo": "f"}, "estrutura"),
    ({"estrutura": "UBERON0000995\n", "corpo": "f"}, "estrutura"),
    ({"estrutura": "CL0000057", "corpo": "f"}, "estrutura"),
    ({"corpo": "F"}, "corpo"),
    ({"corpo": "x"}, "corpo"),
    ({"corpo": ""}, "corpo"),
    ({"corpo": None}, "corpo"),
    ({"tipo": "imagem"}, "tipo"),
    ({"versao": "0123456789ABCDEF"}, "versao"),
    ({"versao": "0123"}, "versao"),
    ({"comentario": "x" * 501}, "comentario"),
    ({"comentario": "CPF 123.456.789-09"}, "comentario"),
])
def test_dominio_recusa_entrada_fora_do_contrato_sem_tocar_o_banco(banco, extra, campo):
    with pytest.raises(atlas.ApontamentoInvalido) as erro:
        _apontar(**extra)
    assert erro.value.detalhes[0]["campo"] == campo
    assert banco.linhas == [] and banco.travas == []


def test_dominio_limita_por_contagem_dez_por_dia_e_um_por_estrutura_e_tipo(banco):
    assert atlas.TETO_DIARIO == 10 and atlas.JANELA == timedelta(hours=24)
    for n in range(10):
        _apontar(estrutura=f"FMA{1000 + n}")
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(estrutura="FMA2000")
    assert erro.value.motivo == "diario" and len(banco.linhas) == 10
    # Outro associado não é afetado pelo teto deste.
    assert _apontar(contact_id=OUTRO_CID, estrutura="FMA2000") == 11
    # Janela MÓVEL de 24 h: o que saiu da janela deixa de contar.
    banco.linhas[0]["agora"] -= timedelta(hours=24, seconds=1)
    assert _apontar(estrutura="FMA2000") == 12
    with pytest.raises(atlas.LimiteApontamentos):
        _apontar(estrutura="FMA2001")


def test_dominio_recusa_repeticao_da_mesma_estrutura_e_tipo_na_janela(banco):
    _apontar()
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(comentario="de novo")
    assert erro.value.motivo == "repetido" and len(banco.linhas) == 1
    # Outro tipo na mesma estrutura, e o mesmo tipo em outra estrutura, valem.
    _apontar(tipo="texto")
    _apontar(estrutura="FMA24475")
    # O mesmo par de outro associado também.
    _apontar(contact_id=OUTRO_CID)
    assert len(banco.linhas) == 4
    # Passada a janela, o mesmo par volta a valer.
    banco.linhas[0]["agora"] -= timedelta(hours=24, seconds=1)
    _apontar()
    assert len(banco.linhas) == 5


def test_dominio_no_corpo_feminino_aceita_fma_e_uberon_e_conta_a_repeticao_por_corpo(banco):
    assert atlas.CORPOS == ("m", "f")
    # A mesma estrutura nos dois corpos são duas fichas: apontar numa não bloqueia a outra.
    _apontar()
    _apontar(corpo="f")
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(corpo="f", comentario="de novo")
    assert erro.value.motivo == "repetido"
    _apontar(corpo="f", estrutura="UBERON0000995", tipo="texto")
    assert [(linha["corpo"], linha["e"], linha["t"]) for linha in banco.linhas] == [
        ("m", "FMA24474", "nome"), ("f", "FMA24474", "nome"), ("f", "UBERON0000995", "texto")]
    # O teto diário é do associado, somando os dois corpos.
    for n in range(7):
        _apontar(corpo="f" if n % 2 else "m", estrutura=f"FMA{3000 + n}")
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(corpo="f", estrutura="UBERON0002107")
    assert erro.value.motivo == "diario" and len(banco.linhas) == 10


# ------------------------------------------------------------------ rota
@pytest.fixture
def api(monkeypatch, banco):
    from fastapi.testclient import TestClient

    from app import audit, flags
    from app.api.v1 import atlas as rota
    from app.csrf import exigir_csrf
    from app.limites import LimiteJanela
    from app.main import app
    from app.session_guard import Associado, require_associado

    estado = SimpleNamespace(flags={"atlas_anatomia": True}, cid=CID, usos=[], auditados=[], banco=banco)

    def associado() -> Associado:
        return Associado(sub="sub-" + estado.cid[:8], contact_id=estado.cid, nome="Ana", email=None, cpf_mask=None,
                         auth_at=int(time.time()), amr=("pwd",), idp_auth_time=int(time.time()))

    app.dependency_overrides[require_associado] = associado
    app.dependency_overrides[exigir_csrf] = lambda: None
    monkeypatch.setattr(flags, "_ler_tabela", lambda: estado.flags)
    monkeypatch.setattr(uso, "_gravar", lambda linhas: estado.usos.extend(linhas))
    monkeypatch.setattr(audit, "registrar_isolado", lambda request, **kw: estado.auditados.append(kw))
    monkeypatch.setattr(rota, "_limite_apontamento", LimiteJanela(1000, 60))
    estado.recarregar = flags.limpar_cache
    estado.sem_override = lambda dependencia: app.dependency_overrides.pop(
        {"csrf": exigir_csrf, "sessao": require_associado}[dependencia])
    flags.limpar_cache()
    try:
        yield TestClient(app, base_url="https://minha.apm.org.br"), estado
    finally:
        app.dependency_overrides.clear()
        flags.limpar_cache()


def _corpo(**extra):
    return {"estrutura": "FMA24474", "tipo": "nome", "versao": VERSAO, **extra}


def test_rota_grava_responde_201_com_o_id_e_registra_uso_so_com_o_tipo(api):
    c, estado = api
    r = c.post(ROTA, json=_corpo(tipo="texto", comentario="  O texto fala do\r\nfêmur errado.  "))
    assert r.status_code == 201 and r.json() == {"id": 1}
    [linha] = estado.banco.linhas
    assert (linha["c"], linha["e"], linha["t"], linha["versao"]) == (CID, "FMA24474", "texto", VERSAO)
    assert linha["comentario"] == "O texto fala do\nfêmur errado."
    assert re.fullmatch(r"[0-9a-f]{64}", linha["sub_hash"]) and linha["sub_hash"] != "sub-" + CID[:8]
    assert linha["request_id"] == r.headers["x-request-id"]
    # evento_uso: depois da gravação, só o tipo — nunca a estrutura nem o comentário (ADR-0029).
    [evento] = estado.usos
    assert (evento["acao"], evento["entidade"], evento["entidade_id"], evento["origem"]) == (
        "atlas_erro_apontar", "atlas_apontamento", None, "servidor")
    assert json.loads(evento["detalhes"]) == {"tipo": "texto", "corpo": "m"} and evento["contact_id"] == CID
    assert "FMA" not in str(evento) and "fêmur" not in str(evento)
    assert linha["corpo"] == "m"
    # Sem comentário (ausente, null ou só espaços) grava NULL.
    for n, extra in enumerate(({}, {"comentario": None}, {"comentario": "  \n "}), start=1):
        r = c.post(ROTA, json=_corpo(estrutura=f"FMA{n}", **extra))
        assert r.status_code == 201 and estado.banco.linhas[-1]["comentario"] is None, extra


def test_rota_grava_o_corpo_feminino_com_identificador_uberon_ou_fma(api):
    c, estado = api
    r = c.post(ROTA, json=_corpo(estrutura="UBERON0000995", corpo="f", tipo="modelo"))
    assert r.status_code == 201 and r.json() == {"id": 1}
    assert c.post(ROTA, json=_corpo(corpo="f")).status_code == 201
    # A mesma estrutura e o mesmo tipo no masculino são outro apontamento.
    assert c.post(ROTA, json=_corpo()).status_code == 201
    assert [(linha["corpo"], linha["e"], linha["t"]) for linha in estado.banco.linhas] == [
        ("f", "UBERON0000995", "modelo"), ("f", "FMA24474", "nome"), ("m", "FMA24474", "nome")]
    # evento_uso leva o tipo e o corpo; a estrutura continua fora (ADR-0029, ADR-0031).
    assert [json.loads(evento["detalhes"]) for evento in estado.usos] == [
        {"tipo": "modelo", "corpo": "f"}, {"tipo": "nome", "corpo": "f"}, {"tipo": "nome", "corpo": "m"}]
    assert "UBERON" not in str(estado.usos) and "FMA" not in str(estado.usos)
    # Repetição no mesmo corpo: 429.
    r = c.post(ROTA, json=_corpo(estrutura="UBERON0000995", corpo="f", tipo="modelo"))
    assert r.status_code == 429 and r.json()["detalhes"] == [{"campo": "limite", "mensagem": "repetido"}]


def test_rota_com_flag_desligada_responde_404_sem_gravar(api):
    c, estado = api
    estado.flags = {"atlas_anatomia": False}
    estado.recarregar()
    r = c.post(ROTA, json=_corpo())
    assert r.status_code == 404 and r.json()["erro"] == "recurso_desligado"
    # A flag vem antes da validação do corpo: corpo inválido também é 404.
    assert c.post(ROTA, json={"estrutura": "x"}).json()["erro"] == "recurso_desligado"
    # Flag ausente da tabela (sql/019 não aplicada) = desligada.
    estado.flags = {}
    estado.recarregar()
    assert c.post(ROTA, json=_corpo()).json()["erro"] == "recurso_desligado"
    assert estado.banco.linhas == [] and estado.banco.travas == [] and estado.usos == []


def test_rota_sem_sessao_responde_401_e_sem_csrf_403_sem_gravar(api):
    c, estado = api
    estado.sem_override("csrf")
    r = c.post(ROTA, json=_corpo())
    assert r.status_code == 403 and r.json()["erro"] == "csrf_invalido"
    assert estado.auditados[-1]["tipo"] == "csrf_recusado"
    # Token qualquer, sem sessão que o tenha emitido: recusado do mesmo jeito.
    r = c.post(ROTA, json=_corpo(), headers={"X-CSRF-Token": "x" * 43, "Sec-Fetch-Site": "same-origin"})
    assert r.status_code == 403 and r.json()["erro"] == "csrf_invalido"
    # Formulário de terceiro (sem preflight) nem chega ao token.
    r = c.post(ROTA, content=json.dumps(_corpo()), headers={"Content-Type": "text/plain"})
    assert r.status_code == 415 and r.json()["erro"] == "tipo_nao_suportado"
    # Sem sessão: 401 antes do CSRF (ordem sessão → CSRF).
    estado.sem_override("sessao")
    r = c.post(ROTA, json=_corpo())
    assert r.status_code == 401 and r.json()["erro"] == "nao_autenticado"
    assert estado.banco.linhas == [] and estado.usos == []


@pytest.mark.parametrize("corpo,campo", [
    (_corpo(estrutura="fma24474"), "estrutura"),                 # id fora do padrão
    (_corpo(estrutura="FMA12345678"), "estrutura"),
    (_corpo(estrutura="24474"), "estrutura"),
    (_corpo(estrutura="FMA24474\n"), "estrutura"),
    (_corpo(estrutura="UBERON0000995"), "estrutura"),            # UBERON fora do corpo feminino
    (_corpo(estrutura="UBERON0000995", corpo="m"), "estrutura"),
    (_corpo(estrutura="UBERON995", corpo="f"), "estrutura"),
    (_corpo(estrutura="UBERON0000995\n", corpo="f"), "estrutura"),
    (_corpo(corpo="F"), "corpo"),                                 # corpo desconhecido
    (_corpo(corpo="feminino"), "corpo"),
    (_corpo(corpo=None), "corpo"),
    (_corpo(corpo=1), "corpo"),
    (_corpo(tipo="imagem"), "tipo"),                             # tipo desconhecido
    (_corpo(tipo=None), "tipo"),
    (_corpo(comentario="x" * 501), "comentario"),                # comentário > 500
    (_corpo(comentario="x" * 2001), "comentario"),
    (_corpo(comentario="tem \x07 controle"), "comentario"),
    (_corpo(comentario="CPF 123.456.789-09"), "comentario"),
    (_corpo(comentario=["lista"]), "comentario"),
    (_corpo(versao="0123456789ABCDEF"), "versao"),               # versão fora do padrão
    (_corpo(versao="v1"), "versao"),
    (_corpo(contact_id=OUTRO_CID), "contact_id"),                # campo extra (identidade vem da sessão)
    (_corpo(nome="Fêmur"), "nome"),
    ({"tipo": "nome", "versao": VERSAO}, "estrutura"),           # campo ausente
    ({"estrutura": "FMA24474", "tipo": "nome"}, "versao"),
])
def test_rota_recusa_corpo_fora_do_esquema_fechado(api, corpo, campo):
    c, estado = api
    r = c.post(ROTA, json=corpo)
    assert r.status_code == 400 and r.json()["erro"] == "entrada_invalida", corpo
    assert [d["campo"] for d in r.json()["detalhes"]] == [campo]
    # O valor recebido nunca é ecoado (poderia carregar dado pessoal).
    assert "123.456.789-09" not in r.text and OUTRO_CID not in r.text
    assert estado.banco.linhas == [] and estado.usos == []


def test_rota_recusa_corpo_que_nao_e_objeto_json(api):
    c, estado = api
    for conteudo in ("[]", '"FMA24474"', "{", ""):
        r = c.post(ROTA, content=conteudo, headers={"Content-Type": "application/json"})
        assert r.status_code == 400 and r.json()["erro"] == "entrada_invalida", conteudo
    assert estado.banco.linhas == []


def test_rota_limite_diario_responde_429_no_contrato_unico(api):
    c, estado = api
    for n in range(10):
        assert c.post(ROTA, json=_corpo(estrutura=f"FMA{100 + n}")).status_code == 201
    r = c.post(ROTA, json=_corpo(estrutura="FMA999"))
    assert r.status_code == 429 and r.json()["erro"] == "limite_negocio"
    assert r.json()["detalhes"] == [{"campo": "limite", "mensagem": "diario"}]
    assert "24 horas" in r.json()["mensagem"] and r.json()["request_id"] == r.headers["x-request-id"]
    assert len(estado.banco.linhas) == 10 and len(estado.usos) == 10
    # Outro associado continua podendo apontar.
    estado.cid = OUTRO_CID
    assert c.post(ROTA, json=_corpo(estrutura="FMA999")).status_code == 201


def test_rota_repeticao_da_mesma_estrutura_e_tipo_responde_429(api):
    c, estado = api
    assert c.post(ROTA, json=_corpo()).status_code == 201
    r = c.post(ROTA, json=_corpo(comentario="insistindo"))
    assert r.status_code == 429 and r.json()["erro"] == "limite_negocio"
    assert r.json()["detalhes"] == [{"campo": "limite", "mensagem": "repetido"}]
    assert c.post(ROTA, json=_corpo(tipo="modelo")).status_code == 201
    assert len(estado.banco.linhas) == 2 and len(estado.usos) == 2


def test_rota_limite_por_minuto_vem_antes_do_banco(api, monkeypatch):
    from app.api.v1 import atlas as rota
    from app.limites import LimiteJanela

    c, estado = api
    monkeypatch.setattr(rota, "_limite_apontamento", LimiteJanela(1, 60))
    assert c.post(ROTA, json=_corpo()).status_code == 201
    r = c.post(ROTA, json=_corpo(estrutura="FMA2"))
    assert r.status_code == 429 and r.json()["erro"] == "limite_taxa" and r.headers["retry-after"] == "60"
    assert len(estado.banco.linhas) == 1 and len(estado.banco.travas) == 1


def test_rota_sem_a_migracao_ou_com_o_banco_fora_responde_503_sem_registrar_uso(api):
    c, estado = api
    estado.banco.falha = ProgrammingError("INSERT", {}, Exception(1146, "Table 'atlas_apontamento' doesn't exist"))
    r = c.post(ROTA, json=_corpo())
    assert r.status_code == 503 and r.json()["erro"] == "recurso_indisponivel"
    # `sql/021` ainda não aplicada: a coluna `corpo` não existe (PyMySQL entrega como OperationalError).
    estado.banco.falha = OperationalError("SELECT", {}, Exception(1054, "Unknown column 'corpo' in 'field list'"))
    r = c.post(ROTA, json=_corpo(corpo="f"))
    assert r.status_code == 503 and r.json()["erro"] == "recurso_indisponivel" and "corpo" not in r.text
    estado.banco.falha = OperationalError("SELECT", {}, Exception(2013, "Lost connection"))
    r = c.post(ROTA, json=_corpo())
    assert r.status_code == 503 and r.json()["erro"] == "fonte_indisponivel"
    assert "atlas_apontamento" not in r.text and estado.usos == []


def test_rota_sem_vinculo_com_o_crm_nao_aponta(api):
    c, estado = api
    estado.cid = "nao-e-guid"
    r = c.post(ROTA, json=_corpo())
    assert r.status_code == 403 and r.json()["erro"] == "cadastro_sem_contato"
    assert estado.banco.linhas == []


def test_rota_esta_no_contrato_openapi_e_so_aceita_post(api):
    from scripts import openapi_export

    c, _ = api
    assert c.get(ROTA).status_code == 405
    esquema = openapi_export.gerar()
    operacao = esquema["paths"][ROTA]
    assert set(operacao) == {"post"} and operacao["post"]["operationId"] == "apontar_erro_atlas"
    assert operacao["post"]["responses"]["201"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "ApontamentoAtlasResposta")
    entrada = esquema["components"]["schemas"]["ApontamentoEntrada"]
    assert entrada["additionalProperties"] is False
    assert set(entrada["required"]) == {"estrutura", "tipo", "versao"}
    assert set(entrada["properties"]) == {"estrutura", "corpo", "tipo", "comentario", "versao"}
    assert entrada["properties"]["corpo"]["enum"] == ["m", "f"] and entrada["properties"]["corpo"]["default"] == "m"
    assert entrada["properties"]["estrutura"]["pattern"] == atlas.RE_ESTRUTURA.pattern


# ------------------------------------------------------- catálogo de uso
def test_catalogo_de_uso_do_atlas_nunca_leva_a_estrutura_nem_o_termo():
    assert {"atlas_estrutura_ver", "atlas_buscar", "atlas_sistema_alternar", "atlas_medicao",
            "atlas_corpo_trocar"} <= uso.ACOES_UI
    assert "atlas_erro_apontar" in uso.CATALOGO and "atlas_erro_apontar" not in uso.ACOES_UI

    rota, det = uso._validar(uso.Evento("atlas_estrutura_ver", "rota", "/area/atlas",
                                        {"sistema": "esqueleto", "origem": "busca"}), "ui")
    assert rota == "/area/atlas" and json.loads(det) == {"sistema": "esqueleto", "origem": "busca"}
    # Ficha de região ou classe (não é uma estrutura do modelo): o sistema vai como `conceito`.
    _, det = uso._validar(uso.Evento("atlas_estrutura_ver", "rota", "/area/atlas",
                                     {"sistema": "conceito", "origem": "trilha"}), "ui")
    assert json.loads(det) == {"sistema": "conceito", "origem": "trilha"}
    for origem in ("modelo", "busca", "lista", "trilha", "link"):
        _, det = uso._validar(uso.Evento("atlas_estrutura_ver", "rota", "/area/atlas", {"origem": origem}), "ui")
        assert json.loads(det) == {"origem": origem}
    # Chave fora do catálogo (a estrutura, o nome, o termo) e valor fora do tipo caem.
    _, det = uso._validar(uso.Evento("atlas_estrutura_ver", "rota", "/area/atlas", {
        "sistema": "FMA24474", "origem": "email", "estrutura": "FMA24474", "nome": "femur", "id": "FMA24474"}), "ui")
    assert det is None
    for sistema in ("fma24474", "ab", "x" * 17, "sistema-nervoso", "Esqueleto", 7):
        _, det = uso._validar(uso.Evento("atlas_sistema_alternar", "rota", "/area/atlas",
                                         {"sistema": sistema, "estado": "ligado"}), "ui")
        assert json.loads(det) == {"estado": "ligado"}, sistema

    _, det = uso._validar(uso.Evento("atlas_buscar", "rota", "/area/atlas", {"resultados": 64, "termo": "femur",
                                                                             "q": "femur", "tamanho": 5}), "ui")
    assert json.loads(det) == {"resultados": 64}
    for invalido in (65, -1, "3", True, 2.5):
        _, det = uso._validar(uso.Evento("atlas_buscar", "rota", "/area/atlas", {"resultados": invalido}), "ui")
        assert det is None, invalido

    _, det = uso._validar(uso.Evento("atlas_sistema_alternar", "rota", "/area/atlas",
                                     {"sistema": "musculos", "estado": "desligado"}), "ui")
    assert json.loads(det) == {"sistema": "musculos", "estado": "desligado"}
    _, det = uso._validar(uso.Evento("atlas_sistema_alternar", "rota", "/area/atlas",
                                     {"sistema": "musculos", "estado": "meio"}), "ui")
    assert json.loads(det) == {"sistema": "musculos"}

    # `entidade_id` das ações do atlas só pode ser a rota: a estrutura não entra por essa porta.
    for acao in ("atlas_estrutura_ver", "atlas_buscar", "atlas_sistema_alternar", "atlas_medicao",
                 "atlas_corpo_trocar"):
        for entidade_id in ("FMA24474", "/area/atlas/FMA24474", "/area/atlas/fma24474", "/area/atlas/_",
                            "/area/atlas#e=FMA24474", "/area/perfil"):
            with pytest.raises(ValueError, match="entidade_id"):
                uso._validar(uso.Evento(acao, "rota", entidade_id, {}), "ui")
        with pytest.raises(ValueError, match="origem"):
            uso._validar(uso.Evento(acao, "rota", "/area/atlas", {}), "servidor")
        with pytest.raises(ValueError, match="entidade"):
            uso._validar(uso.Evento(acao, "beneficio", None, {}), "ui")

    # Do servidor: só o tipo; id de apontamento ou de estrutura em `entidade_id` é recusado.
    eid, det = uso._validar(uso.Evento("atlas_erro_apontar", "atlas_apontamento", None,
                                       {"tipo": "modelo", "estrutura": "FMA24474", "comentario": "x"}), "servidor")
    assert eid is None and json.loads(det) == {"tipo": "modelo"}
    _, det = uso._validar(uso.Evento("atlas_erro_apontar", "atlas_apontamento", None,
                                     {"tipo": "nome", "corpo": "f"}), "servidor")
    assert json.loads(det) == {"tipo": "nome", "corpo": "f"}
    _, det = uso._validar(uso.Evento("atlas_erro_apontar", "atlas_apontamento", None, {"tipo": "imagem"}), "servidor")
    assert det is None
    with pytest.raises(ValueError, match="entidade_id"):
        uso._validar(uso.Evento("atlas_erro_apontar", "atlas_apontamento", "FMA24474", {"tipo": "nome"}), "servidor")
    with pytest.raises(ValueError, match="origem"):
        uso._validar(uso.Evento("atlas_erro_apontar", "atlas_apontamento", None, {"tipo": "nome"}), "ui")


def test_catalogo_de_uso_do_atlas_leva_o_corpo_e_so_m_ou_f():
    """ADR-0031: o mesmo sistema existe nos dois corpos; o evento diz de qual é."""
    casos = {
        "atlas_estrutura_ver": {"sistema": "reprodutor", "origem": "lista"},
        "atlas_buscar": {"resultados": 3},
        "atlas_sistema_alternar": {"sistema": "mama", "estado": "ligado"},
        "atlas_corpo_trocar": {},
        "atlas_medicao": {"classe": "celular", "nivel": "leve"},
    }
    for acao, detalhes in casos.items():
        for corpo in ("m", "f"):
            _, det = uso._validar(uso.Evento(acao, "rota", "/area/atlas", {**detalhes, "corpo": corpo}), "ui")
            assert json.loads(det) == {**detalhes, "corpo": corpo}, acao
        # Valor fora do par cai sozinho; o resto do evento é mantido.
        for invalido in ("F", "feminino", "x", "", 1, None, ["f"]):
            _, det = uso._validar(uso.Evento(acao, "rota", "/area/atlas", {**detalhes, "corpo": invalido}), "ui")
            assert (json.loads(det) if det else {}) == detalhes, (acao, invalido)
    # A troca de corpo não leva mais nada: nem a estrutura que estava aberta, nem o sistema.
    _, det = uso._validar(uso.Evento("atlas_corpo_trocar", "rota", "/area/atlas", {
        "corpo": "f", "estrutura": "UBERON0000995", "sistema": "reprodutor", "de": "m"}), "ui")
    assert json.loads(det) == {"corpo": "f"}
    # O teto de chaves da rota de uso acompanha o catálogo (a medição é a maior: 11 chaves).
    assert len(uso.CATALOGO["atlas_medicao"].detalhes) == 11 and uso.DETALHES_CHAVES_UI_MAX >= 11


@pytest.mark.parametrize("arquivo", ["sistemas.json", "sistemas-feminino.json"])
def test_sistemas_do_pipeline_cabem_no_validador_de_sistema(arquivo):
    """O slug aceito em `evento_uso` precisa cobrir os sistemas que o pipeline gera, nos dois corpos."""
    sistemas = json.loads((RAIZ / "ferramentas/atlas" / arquivo).read_text(encoding="utf-8"))["sistemas"]
    assert sistemas and all(uso._RE_SISTEMA_ATLAS.match(s["id"]) for s in sistemas), [s["id"] for s in sistemas]


# ------------------------------------------------ exportação do titular
class _Resultado:
    def __init__(self, linhas):
        self._linhas = list(linhas)

    def first(self):
        return self._linhas[0] if self._linhas else None

    def all(self):
        return list(self._linhas)

    def __iter__(self):
        return iter(self._linhas)


class _DbExportacao:
    def __init__(self, apontamentos=(), erro: Exception | None = None, erro_so_com: str | None = None) -> None:
        self.apontamentos = apontamentos
        self.erro = erro
        self.erro_so_com = erro_so_com  # o erro só acontece na consulta que contém este trecho
        self.consultas: list[tuple[str, dict]] = []
        self.savepoints = 0

    def execute(self, sql, parametros=None):
        self.consultas.append((str(sql), dict(parametros or {})))
        if "atlas_apontamento" in str(sql):
            if self.erro is not None and (self.erro_so_com is None or self.erro_so_com in str(sql)):
                raise self.erro
            return _Resultado(self.apontamentos)
        return _Resultado([])

    @contextlib.contextmanager
    def begin_nested(self):
        self.savepoints += 1
        yield


def test_exportacao_do_titular_traz_os_apontamentos_do_atlas():
    assert "apontamentos_atlas" in titular.GRUPOS_EXPORTADOS
    linhas = [
        SimpleNamespace(estrutura_id="FMA24474", corpo="m", tipo="nome", comentario="Lado trocado.",
                        versao_conteudo=VERSAO, criado_em=datetime(2027, 1, 5, 12, 30, 0, 123456)),
        SimpleNamespace(estrutura_id="UBERON0000995", corpo="f", tipo="modelo", comentario=None,
                        versao_conteudo=VERSAO, criado_em=datetime(2027, 1, 4, 9, 0)),
    ]
    db = _DbExportacao(linhas)
    dados = titular._coletar(db, CID)
    assert set(titular.GRUPOS_EXPORTADOS) <= set(dados)
    assert dados["apontamentos_atlas"] == [
        {"estrutura": "FMA24474", "corpo": "m", "tipo": "nome", "comentario": "Lado trocado.",
         "versao_conteudo": VERSAO, "criado_em": "2027-01-05T12:30:00.123456Z"},
        {"estrutura": "UBERON0000995", "corpo": "f", "tipo": "modelo", "comentario": None,
         "versao_conteudo": VERSAO, "criado_em": "2027-01-04T09:00:00Z"},
    ]
    # Só do próprio titular, por parâmetro; nada de contact_id ou sub_hash no arquivo.
    [(sql, parametros)] = [c for c in db.consultas if "atlas_apontamento" in c[0]]
    assert "WHERE contact_id = :c" in sql and parametros["c"] == CID and db.savepoints == 1
    assert " corpo AS corpo" in sql
    assert CID not in str(dados) and "sub_hash" not in str(dados)


def test_exportacao_sem_a_sql_020_sai_sem_a_secao_e_outro_erro_propaga():
    ausente = ProgrammingError("SELECT", {}, Exception(1146, "Table 'area_associado.atlas_apontamento' doesn't exist"))
    assert titular._coletar(_DbExportacao(erro=ausente), CID)["apontamentos_atlas"] == []
    outro = ProgrammingError("SELECT", {}, Exception(1064, "You have an error in your SQL syntax"))
    with pytest.raises(ProgrammingError):
        titular._coletar(_DbExportacao(erro=outro), CID)


def test_exportacao_sem_a_sql_021_entrega_os_apontamentos_como_do_corpo_masculino():
    """Sem a coluna `corpo` só existia o masculino: a consulta é refeita com o valor fixo."""
    sem_coluna = OperationalError("SELECT", {}, Exception(1054, "Unknown column 'corpo' in 'field list'"))
    linhas = [SimpleNamespace(estrutura_id="FMA24474", corpo="m", tipo="nome", comentario=None,
                              versao_conteudo=VERSAO, criado_em=datetime(2027, 1, 5, 12, 30))]
    db = _DbExportacao(linhas, erro=sem_coluna, erro_so_com="corpo AS corpo")
    assert titular._coletar(db, CID)["apontamentos_atlas"] == [
        {"estrutura": "FMA24474", "corpo": "m", "tipo": "nome", "comentario": None, "versao_conteudo": VERSAO,
         "criado_em": "2027-01-05T12:30:00Z"}]
    consultas = [sql for sql, _ in db.consultas if "atlas_apontamento" in sql]
    assert len(consultas) == 2 and "'m' AS corpo" in consultas[1] and db.savepoints == 2
    # Sem a coluna E sem a tabela não acontece (a 021 altera a tabela da 020), mas a tabela pode
    # sumir entre as duas tentativas: continua saindo sem a seção.
    ausente = ProgrammingError("SELECT", {}, Exception(1146, "Table 'atlas_apontamento' doesn't exist"))
    assert titular._coletar(_DbExportacao(erro=ausente), CID)["apontamentos_atlas"] == []
    # Outro erro operacional (conexão) propaga: a exportação não sai pela metade.
    queda = OperationalError("SELECT", {}, Exception(2013, "Lost connection"))
    with pytest.raises(OperationalError):
        titular._coletar(_DbExportacao(erro=queda), CID)
