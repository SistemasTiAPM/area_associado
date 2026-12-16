"""RD Station em simulação e fila de ligações com MySQL REAL (migrações 000–018) — ADR-0027.

Rodar com TESTE_DB_* (usuário da aplicação, `apm_area`): prova que os grants por coluna da
`sql/018` bastam. O RD é o simulado (`RD_MODE=stub`, só em development/test). Cada teste usa
contatos novos e restringe os jobs às próprias linhas (`ids`/`contatos`).

Cobre: supressão na produção da outbox (autorização, frequência, cancelamento; transacional
nunca), retirada da autorização suprimindo o que está pendente e marcando a sincronia na mesma
transação, os jobs `enviar_rd` e `sincronizar_rd` (inativo, simulação, envio, fato mudou, sem
e-mail, falhas, corrida de versão) e a entrega diária da fila de ligações.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.integracoes.rdstation import RdError

pytestmark = pytest.mark.mysql

FLAGS = {"comunicacao_outbox": True, "lgpd_consentimentos": True, "perfil_preferencias": True,
         "cancelamento_online": True}


def _agora() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _db():
    from app.database import session_scope

    return session_scope()


@pytest.fixture
def rd(monkeypatch):
    """RD simulado ATIVO: modo stub, flag ligada, caches zerados. Devolve o stub."""
    from app import flags, prontidao
    from app.config import get_settings
    from app.dominio import ajuda
    from app.dominio.solicitacoes import esquema, parametros
    from app.integracoes import rdstation
    from app.integracoes.rdstation_stub import ClienteRdStub
    from app.jobs import rd as jobs_rd

    monkeypatch.setenv("RD_MODE", "stub")
    monkeypatch.setenv("CENTRAL_EMAIL", "central.teste@example.org")
    get_settings.cache_clear()
    for modulo in (prontidao, flags, parametros, ajuda):
        modulo.limpar_cache()
    esquema.redefinir()
    jobs_rd.redefinir()
    estado = dict(FLAGS)
    monkeypatch.setattr(flags, "_ler_tabela", lambda: estado)
    stub = ClienteRdStub()
    rdstation.redefinir_rd(stub)
    stub.flags = estado  # o teste desliga uma flag mexendo aqui + flags.limpar_cache()
    yield stub
    rdstation.redefinir_rd(None)
    jobs_rd.redefinir()
    flags.limpar_cache()
    prontidao.limpar_cache()
    get_settings.cache_clear()


def _ctx(aplicar: bool = True, agora: datetime | None = None):
    from app.jobs.base import Contexto

    return Contexto(job="teste_job", aplicar=aplicar, agora=agora or _agora() + timedelta(seconds=2))


def _cid(email: str | None = "contato.teste@example.org", tipo: str = "Efetivo") -> str:
    """Contato novo com a linha de `associado` e o cache do perfil (e-mail lido pelo job)."""
    cid = str(uuid.uuid4())
    with _db() as db:
        db.execute(text(
            "INSERT INTO associado (contact_id, sub_hash, primeiro_acesso_em, ultimo_acesso_em) "
            "VALUES (:c, :h, :agora, :agora)"), {"c": cid, "h": secrets.token_hex(32), "agora": _agora()})
        db.execute(text(
            "INSERT INTO associado_perfil (contact_id, nome, email, num_contato, tipo_associado, status_associativo, "
            " data_filiacao, origem, atualizado_em) VALUES (:c, 'CONTATO DE TESTE', :e, '000123', :t, 'Ativo', "
            " '2020-01-01', 'stub', :agora)"), {"c": cid, "e": email, "t": tipo, "agora": _agora()})
    return cid


def _criar(cid: str, tipo: str = "outro", campos: dict | None = None) -> str:
    from app.dominio.solicitacoes import schemas, servico

    campos = schemas.validar(tipo, campos or {"assunto": "Assunto de teste", "mensagem": "Mensagem de teste."})
    return servico.criar(contact_id=cid, sub_hash=secrets.token_hex(32), tipo_servico=tipo, campos=campos,
                         chave_idempotencia=str(uuid.uuid4())).id


def _enfileirar(cid: str, gatilho: str, referencia: str | None = None) -> int:
    """Um gatilho no canal `rd`, como a produção faz (mesma função, transação própria)."""
    from app.dominio import comunicacao

    referencia = referencia or f"ben-{secrets.token_hex(6)}"
    with _db() as db:
        comunicacao.enfileirar(db, gatilho=gatilho, contact_id=cid, referencia_tipo="beneficio",
                               referencia_id=referencia, destinos=[("rd", "associado")])
    return int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND gatilho = :g AND referencia_id = :r "
                   "AND canal = 'rd'", c=cid, g=gatilho, r=referencia).id)


def _um(sql: str, **parametros):
    with _db() as db:
        return db.execute(text(sql), parametros).first()


def _evento(eid: int):
    return _um("SELECT status, supressao_motivo, tentativas, proxima_tentativa_em, externo_id FROM comunicacao_evento "
               "WHERE id = :i", i=eid)


def _autorizar(cid: str, concedido: bool = True) -> None:
    from app.dominio import consentimento

    consentimento.registrar(contact_id=cid, sub_hash=None, finalidade="ofertas_parceiros", canal="email",
                            valor="concedido" if concedido else "retirado", versao="v0")


def _sync(cid: str):
    return _um("SELECT pendente_desde, motivo, versao, tentativas, proxima_em, erro_codigo, sincronizado_em, externo_id "
               "FROM rd_contato_sync WHERE contact_id = :c", c=cid)


# ------------------------------------------------------------------- banco
def test_018_grants_por_coluna_e_motivo_preferencia(rd):
    from app import prontidao
    from app.dominio import comunicacao

    assert prontidao.disponivel("rd")
    cid = _cid()
    with _db() as db:
        assert comunicacao.marcar_sincronia_rd(db, contact_id=cid, motivo="cadastro") is True
    for sql in ("UPDATE rd_contato_sync SET contact_id = UUID() WHERE contact_id = :c",
                "UPDATE rd_contato_sync SET criado_em = UTC_TIMESTAMP(6) WHERE contact_id = :c",
                "DELETE FROM rd_contato_sync WHERE contact_id = :c"):
        with pytest.raises(DBAPIError) as erro:
            with _db() as db:
                db.execute(text(sql), {"c": cid})
        assert "denied" in str(erro.value).lower(), sql
    with pytest.raises(ValueError):
        with _db() as db:
            comunicacao.marcar_sincronia_rd(db, contact_id=cid, motivo="curiosidade")


# ------------------------------------------------- supressão na produção
def test_oferta_de_parceiro_so_nasce_pendente_com_autorizacao(rd):
    cid = _cid()
    sem = _evento(_enfileirar(cid, "A03"))
    assert (sem.status, sem.supressao_motivo) == ("suprimido", "sem_consentimento")
    # RF-CM-03: consentimento negado ⇒ linha em `comunicacao_supressao`, nunca em `enviado`.
    assert _um("SELECT COUNT(*) AS n FROM comunicacao_supressao WHERE contact_id = :c AND motivo = 'sem_consentimento'",
               c=cid).n == 1
    _autorizar(cid)
    assert _evento(_enfileirar(cid, "A03")).status == "pendente"
    # Relacionamento da APM (A08) não depende da autorização de ofertas de parceiros.
    outro = _cid()
    assert _evento(_enfileirar(outro, "A08")).status == "pendente"


def test_transacional_nunca_e_suprimido_e_cancelamento_aberto_suprime_ofertas(rd):
    cid = _cid()
    # A04 no canal rd: sem autorização, com frequência mínima e com cancelamento aberto — sai mesmo assim.
    from app.dominio import preferencias

    preferencias.salvar(cid, preferencias.validar({"frequencia": "minima"}))
    _criar(cid, "cancelamento_associacao", {"motivo": "preco", "quer_conversa": False})
    assert _evento(_enfileirar(cid, "A04")).status == "pendente"
    assert _evento(_enfileirar(cid, "A16")).status == "pendente"
    # Oferta com cancelamento aberto: o motivo é o cancelamento (vem antes da autorização).
    oferta = _evento(_enfileirar(cid, "A03"))
    assert (oferta.status, oferta.supressao_motivo) == ("suprimido", "cancelamento")


def test_frequencia_minima_suprime_engajamento_com_motivo_preferencia(rd):
    from app.dominio import preferencias

    cid = _cid()
    _autorizar(cid)
    pendente = _enfileirar(cid, "A08")
    oferta = _enfileirar(cid, "A03")
    transacional = _enfileirar(cid, "A04")
    assert {_evento(i).status for i in (pendente, oferta, transacional)} == {"pendente"}
    # Pedir "só o essencial" suprime, na mesma transação, o que estava para sair…
    preferencias.salvar(cid, preferencias.validar({"frequencia": "minima"}))
    for eid in (pendente, oferta):
        linha = _evento(eid)
        assert (linha.status, linha.supressao_motivo) == ("suprimido", "preferencia")
    assert _evento(transacional).status == "pendente"
    # …e o que nascer depois já nasce suprimido.
    novo = _evento(_enfileirar(cid, "A14"))
    assert (novo.status, novo.supressao_motivo) == ("suprimido", "preferencia")
    assert _sync(cid).motivo == "preferencia"
    # Voltar a "todas as novidades" libera os próximos (os suprimidos não voltam).
    preferencias.salvar(cid, preferencias.validar({"frequencia": "normal"}))
    assert _evento(_enfileirar(cid, "A14", "evt-2")).status == "pendente"
    assert _evento(pendente).status == "suprimido"


def test_retirar_a_autorizacao_suprime_o_pendente_e_marca_a_sincronia_na_mesma_transacao(rd):
    cid = _cid()
    _autorizar(cid)
    primeira = _sync(cid)
    assert primeira.pendente_desde is not None and primeira.motivo == "consentimento" and primeira.versao == 1
    oferta = _enfileirar(cid, "A07")
    relacionamento = _enfileirar(cid, "A08")
    _autorizar(cid, concedido=False)
    linha = _evento(oferta)
    assert (linha.status, linha.supressao_motivo) == ("suprimido", "sem_consentimento")
    assert _evento(relacionamento).status == "pendente"  # não é oferta de parceiro
    segunda = _sync(cid)
    assert segunda.versao == 2 and segunda.pendente_desde == primeira.pendente_desde  # a mais antiga vale
    # Repetir a mesma decisão não grava nem marca de novo.
    _autorizar(cid, concedido=False)
    assert _sync(cid).versao == 2


def test_so_o_que_o_rd_usa_marca_a_sincronia(rd):
    from app.dominio import preferencias
    from app.dominio.solicitacoes import servico

    cid = _cid()
    preferencias.salvar(cid, preferencias.validar({"tratamento": "Dra. Teste", "temas": ["comunidade"]}))
    assert _sync(cid) is None  # tratamento e temas não vão ao RD
    preferencias.salvar(cid, preferencias.validar({"canal_preferido": "email"}))
    assert _sync(cid).motivo == "preferencia" and _sync(cid).versao == 1
    sid = _criar(cid, "cancelamento_associacao", {"motivo": "nao_uso", "quer_conversa": True})
    assert _sync(cid).motivo == "cancelamento" and _sync(cid).versao == 2
    servico.cancelar(cid, sid, motivo=None)  # desistiu do cancelamento: o campo muda de novo
    assert _sync(cid).versao == 3
    outro = _cid()
    _criar(outro)  # solicitação comum não tem nada a ver com o RD
    assert _sync(outro) is None


# ------------------------------------------------------------ job enviar_rd
def test_rd_inativo_suprime_o_gatilho_nos_dois_modos(rd):
    from app import flags
    from app.jobs import rd as jobs_rd

    cid = _cid()
    _criar(cid)
    eid = int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND canal = 'rd' AND gatilho = 'A04'", c=cid).id)
    rd.flags["comunicacao_outbox"] = False
    flags.limpar_cache()
    assert jobs_rd.rd_ativo() is False
    ctx = _ctx(aplicar=False)
    jobs_rd.enviar_rd(ctx, ids=[eid])
    linha = _evento(eid)
    assert (linha.status, linha.supressao_motivo) == ("suprimido", "sem_credencial")
    assert (ctx.lidos, ctx.gravados) == (1, 1) and rd.conversoes == []
    # A fila de sincronia só acumula a marca.
    _autorizar(cid)
    jobs_rd.sincronizar_rd(_ctx(), contatos=[cid])
    assert _sync(cid).pendente_desde is not None and rd.conversoes == []


def test_enviar_rd_simula_sem_tocar_e_depois_envia_a_conversao_com_o_estado(rd):
    from app.jobs import rd as jobs_rd

    cid = _cid()
    sid = _criar(cid)
    eid = int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND canal = 'rd' AND gatilho = 'A04'", c=cid).id)
    ctx = _ctx(aplicar=False)
    jobs_rd.enviar_rd(ctx, ids=[eid])
    assert _evento(eid).status == "pendente" and rd.conversoes == [] and ctx.gravados == 0

    ctx = _ctx()
    jobs_rd.enviar_rd(ctx, ids=[eid])
    linha = _evento(eid)
    assert linha.status == "enviado" and linha.externo_id and linha.tentativas == 1
    assert (ctx.lidos, ctx.gravados, ctx.erros, ctx.erro_sistemico) == (1, 1, 0, None)
    [conversao] = rd.conversoes
    assert conversao == {
        "conversion_identifier": "minha_apm_a04", "email": "contato.teste@example.org", "cf_apm_contactid": cid,
        "cf_apm_categoria": "Efetivo", "cf_apm_cancelamento_pedido": False,
        "cf_apm_suprimir_ofertas": True,  # nunca autorizou ofertas
        "tags": ["minha-apm"],
    }
    assert "CONTATO DE TESTE" not in str(conversao) and sid not in str(conversao)
    envio = _um("SELECT situacao, origem_retorno, canal FROM comunicacao_envio WHERE comunicacao_evento_id = :i", i=eid)
    assert (envio.situacao, envio.origem_retorno, envio.canal) == ("enviado", "rd_api", "rd")
    # Segunda rodada: nada a fazer.
    jobs_rd.enviar_rd(_ctx(), ids=[eid])
    assert len(rd.conversoes) == 1


def test_enviar_rd_revalida_o_fato_a_supressao_e_o_email(rd):
    from app.dominio.solicitacoes import servico
    from app.jobs import rd as jobs_rd

    # Fato mudou: a solicitação foi cancelada antes do envio. O cancelamento já suprime na transação;
    # o job cobre a linha que escapar (reaberta à mão aqui).
    cid = _cid()
    sid = _criar(cid)
    eid = int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND canal = 'rd'", c=cid).id)
    servico.cancelar(cid, sid, motivo=None)
    assert _evento(eid).supressao_motivo == "fato_mudou"
    with _db() as db:
        db.execute(text("UPDATE comunicacao_evento SET status = 'pendente', supressao_motivo = NULL WHERE id = :i"),
                   {"i": eid})
    jobs_rd.enviar_rd(_ctx(), ids=[eid])
    assert (_evento(eid).status, _evento(eid).supressao_motivo) == ("suprimido", "fato_mudou")

    # Supressão mudou depois da produção: autorizou, a oferta nasceu pendente, e a linha da autorização
    # foi trocada por fora (o gancho normal já suprimiria) — o job confere de novo antes de enviar.
    outro = _cid()
    _autorizar(outro)
    oferta = _enfileirar(outro, "A03")
    with _db() as db:
        db.execute(text("INSERT INTO consentimento (contact_id, finalidade, canal, valor, versao, origem) "
                        "VALUES (:c, 'ofertas_parceiros', 'email', 'retirado', 'v0', 'backoffice')"), {"c": outro})
    jobs_rd.enviar_rd(_ctx(), ids=[oferta])
    assert (_evento(oferta).status, _evento(oferta).supressao_motivo) == ("suprimido", "sem_consentimento")

    # Sem e-mail no cache: falha definitiva, com rastro.
    sem_email = _cid(email=None)
    _criar(sem_email)
    eid = int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND canal = 'rd'", c=sem_email).id)
    ctx = _ctx()
    jobs_rd.enviar_rd(ctx, ids=[eid])
    assert _evento(eid).status == "falhou" and ctx.erros == 1
    falha = _um("SELECT situacao, origem_retorno, erro_codigo FROM comunicacao_envio WHERE comunicacao_evento_id = :i",
                i=eid)
    assert (falha.situacao, falha.origem_retorno, falha.erro_codigo) == ("falha", "rd_api", "sem_email")
    assert rd.conversoes == []


def test_enviar_rd_recuo_no_erro_transitorio_e_disjuntor_no_sistemico(rd):
    from app.jobs import rd as jobs_rd

    cid = _cid()
    _criar(cid)
    eid = int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND canal = 'rd'", c=cid).id)
    # Transitório: gasta uma tentativa e agenda a próxima.
    jobs_rd.campos_da_conta()  # conta já lida: a falha injetada cai no envio
    rd.falhas.append(RdError("fonte_indisponivel"))
    ctx = _ctx()
    jobs_rd.enviar_rd(ctx, ids=[eid])
    linha = _evento(eid)
    assert linha.status == "erro" and linha.tentativas == 1 and linha.proxima_tentativa_em > ctx.agora
    assert ctx.erros == 1 and ctx.erro_sistemico is None
    # Sistêmico (limite da conta): a linha volta como estava, sem gastar tentativa, e a rodada para.
    rd.falhas.append(RdError("limite_taxa", 429, retry_after=30))
    ctx = _ctx(agora=linha.proxima_tentativa_em + timedelta(seconds=1))
    jobs_rd.enviar_rd(ctx, ids=[eid])
    linha = _evento(eid)
    assert linha.status == "erro" and linha.tentativas == 1 and ctx.erro_sistemico == "disjuntor: limite_taxa"
    # Recusa definitiva do RD: `falhou` com o código nosso.
    rd.falhas.append(RdError("entrada_invalida", 400, detalhe="invalid_option"))
    ctx = _ctx(agora=linha.proxima_tentativa_em + timedelta(seconds=1))
    jobs_rd.enviar_rd(ctx, ids=[eid])
    assert _evento(eid).status == "falhou" and rd.conversoes == []


def test_conta_sem_o_campo_chave_para_a_rodada_e_troca_de_refresh_token_vira_aviso(rd):
    from app.jobs import rd as jobs_rd

    cid = _cid()
    _criar(cid)
    eid = int(_um("SELECT id FROM comunicacao_evento WHERE contact_id = :c AND canal = 'rd'", c=cid).id)
    del rd.campos["cf_apm_contactid"]
    ctx = _ctx()
    jobs_rd.enviar_rd(ctx, ids=[eid])
    assert _evento(eid).status == "pendente" and _evento(eid).tentativas == 0
    assert ctx.erro_sistemico == "disjuntor: campo_chave_ausente" and rd.conversoes == []

    # Conta corrigida, com um campo opcional a menos e outro de tipo texto: o envio se ajusta.
    rd.campos.update({"cf_apm_contactid": "STRING", "cf_apm_suprimir_ofertas": "STRING"})
    del rd.campos["cf_apm_categoria"]
    jobs_rd.redefinir()
    rd.refresh_mudou = True
    jobs_rd.enviar_rd(_ctx(), ids=[eid])
    assert _evento(eid).status == "enviado"
    [conversao] = rd.conversoes
    assert conversao["cf_apm_suprimir_ofertas"] == "sim" and "cf_apm_categoria" not in conversao
    aviso = _um("SELECT categoria, severidade, rota FROM evento_log WHERE tipo = 'rd_refresh_token_mudou' "
                "ORDER BY id DESC LIMIT 1")
    assert (aviso.categoria, aviso.severidade, aviso.rota) == ("seguranca", "aviso", "job:teste_job")


# ------------------------------------------------------- job sincronizar_rd
def test_sincronizar_rd_leva_o_estado_atual_e_fecha_a_linha(rd):
    from app.dominio import preferencias
    from app.jobs import rd as jobs_rd

    cid = _cid(tipo="Aspirante")
    _autorizar(cid)
    preferencias.salvar(cid, preferencias.validar({"canal_preferido": "email"}))
    assert _sync(cid).versao == 2
    ctx = _ctx(aplicar=False)
    jobs_rd.sincronizar_rd(ctx, contatos=[cid])
    assert _sync(cid).pendente_desde is not None and rd.conversoes == [] and ctx.lidos == 1

    ctx = _ctx()
    jobs_rd.sincronizar_rd(ctx, contatos=[cid])
    linha = _sync(cid)
    assert linha.pendente_desde is None and linha.sincronizado_em is not None and linha.externo_id
    assert (ctx.lidos, ctx.gravados, ctx.erros) == (1, 1, 0)
    [conversao] = rd.conversoes
    assert conversao == {
        "conversion_identifier": "minha_apm_preferencias", "email": "contato.teste@example.org",
        "cf_apm_contactid": cid, "cf_apm_categoria": "Aspirante", "cf_apm_canal_preferido": "email",
        "cf_apm_cancelamento_pedido": False, "cf_apm_suprimir_ofertas": False, "tags": ["minha-apm"],
    }
    # Retirou: em um ciclo o RD recebe `suprimir_ofertas = true` ("descadastro" por campo, DEC-18).
    _autorizar(cid, concedido=False)
    jobs_rd.sincronizar_rd(_ctx(), contatos=[cid])
    assert rd.conversoes[-1]["cf_apm_suprimir_ofertas"] is True and _sync(cid).pendente_desde is None
    # Em dia: nada a enviar.
    jobs_rd.sincronizar_rd(_ctx(), contatos=[cid])
    assert len(rd.conversoes) == 2


def test_sincronizar_rd_nao_perde_a_mudanca_feita_durante_o_envio(rd, monkeypatch):
    from app.jobs import rd as jobs_rd

    cid = _cid()
    _autorizar(cid)
    original = rd.enviar_conversao

    def enviar_e_mudar(identificador, email, campos):
        resultado = original(identificador, email, campos)
        _autorizar(cid, concedido=False)  # o associado muda de ideia enquanto o job envia
        return resultado

    monkeypatch.setattr(rd, "enviar_conversao", enviar_e_mudar)
    jobs_rd.sincronizar_rd(_ctx(), contatos=[cid])
    linha = _sync(cid)
    assert linha.pendente_desde is not None and linha.versao == 2 and linha.sincronizado_em is not None
    monkeypatch.setattr(rd, "enviar_conversao", original)
    jobs_rd.sincronizar_rd(_ctx(), contatos=[cid])
    assert _sync(cid).pendente_desde is None and rd.conversoes[-1]["cf_apm_suprimir_ofertas"] is True


def test_sincronizar_rd_recua_sem_desistir_e_fecha_quando_nao_ha_email(rd):
    from app.jobs import rd as jobs_rd

    cid = _cid()
    _autorizar(cid)
    jobs_rd.campos_da_conta()
    rd.falhas.append(RdError("fonte_indisponivel"))
    ctx = _ctx()
    jobs_rd.sincronizar_rd(ctx, contatos=[cid])
    linha = _sync(cid)
    assert linha.pendente_desde is not None and linha.tentativas == 1 and linha.erro_codigo == "fonte_indisponivel"
    assert linha.proxima_em > ctx.agora and ctx.erros == 1
    jobs_rd.sincronizar_rd(_ctx(), contatos=[cid])  # ainda no recuo: não tenta
    assert _sync(cid).tentativas == 1 and rd.conversoes == []
    # Muitas falhas: o recuo para no teto de 60 min e a linha continua pendente.
    with _db() as db:
        db.execute(text("UPDATE rd_contato_sync SET tentativas = 20, proxima_em = NULL WHERE contact_id = :c"), {"c": cid})
    rd.falhas.append(RdError("fonte_indisponivel"))
    ctx = _ctx()
    jobs_rd.sincronizar_rd(ctx, contatos=[cid])
    linha = _sync(cid)
    assert linha.pendente_desde is not None and linha.tentativas == 20
    assert timedelta(minutes=59) < linha.proxima_em - ctx.agora <= timedelta(minutes=60)
    # Limite da conta: para a rodada sem mexer na linha.
    with _db() as db:
        db.execute(text("UPDATE rd_contato_sync SET proxima_em = NULL WHERE contact_id = :c"), {"c": cid})
    rd.falhas.append(RdError("limite_taxa", 429, retry_after=30))
    ctx = _ctx()
    jobs_rd.sincronizar_rd(ctx, contatos=[cid])
    assert ctx.erro_sistemico == "disjuntor: limite_taxa" and _sync(cid).proxima_em is None

    sem_email = _cid(email="   ")
    _autorizar(sem_email)
    ctx = _ctx()
    jobs_rd.sincronizar_rd(ctx, contatos=[sem_email])
    linha = _sync(sem_email)
    assert linha.pendente_desde is None and linha.erro_codigo == "sem_email" and ctx.erros == 1
    # Uma mudança nova marca de novo.
    _autorizar(sem_email, concedido=False)
    assert _sync(sem_email).pendente_desde is not None and _sync(sem_email).erro_codigo is None


# ---------------------------------------------------------- fila de ligações
def _ligacao(cid: str, motivo: str, sid: str, quando: datetime) -> None:
    with _db() as db:
        db.execute(text("INSERT INTO fila_ligacao (contact_id, motivo, referencia_tipo, referencia_id, criada_em) "
                        "VALUES (:c, :m, 'solicitacao', :s, :q)"), {"c": cid, "m": motivo, "s": sid, "q": quando})


def test_fila_de_ligacoes_lista_so_o_que_ainda_vale_na_ordem_de_atendimento(rd, monkeypatch):
    from app.dominio.solicitacoes import servico
    from app.integracoes import email as email_mod
    from app.jobs import ligacoes

    agora = _agora()
    cid = _cid()
    # Entra sozinho na fila: pedido de cancelamento com "aceito conversar".
    cancelamento = _criar(cid, "cancelamento_associacao", {"motivo": "preco", "quer_conversa": True})
    sem_retorno = _criar(cid)
    _ligacao(cid, "sem_retorno_2", sem_retorno, agora - timedelta(days=3))
    _ligacao(cid, "sem_retorno_2", _criar(_cid()), agora - timedelta(days=2))   # solicitação de OUTRO contato: não casa
    _ligacao(cid, "sem_retorno_2", _criar(cid), agora - timedelta(days=ligacoes.JANELA_DIAS + 1))  # passou de 30 dias
    desistida = _criar(cid)
    _ligacao(cid, "sem_retorno_2", desistida, agora - timedelta(hours=2))
    servico.cancelar(cid, desistida, motivo=None)                                # solicitação encerrada
    assert _um("SELECT COUNT(*) AS n FROM fila_ligacao WHERE contact_id = :c", c=cid).n == 5

    # Só as duas que valem, cancelamento primeiro; a de 3 dias não é "novo".
    itens = ligacoes.itens_do_dia(agora + timedelta(seconds=2), contact_id=cid)
    assert [(i["motivo"], i["tipo"], i["novo"]) for i in itens] == [
        ("cancelamento_conversa", "Cancelamento da associação", "sim"),
        ("sem_retorno_2", "Outro assunto", None),
    ]
    assert {i["nome"] for i in itens} == {"CONTATO DE TESTE"} and {i["num_contato"] for i in itens} == {"000123"}
    # Sem o filtro (como o job roda), os dois também estão lá.
    monkeypatch.setattr(ligacoes, "MAXIMO_ITENS", 5000)
    assert len(ligacoes.itens_do_dia(agora + timedelta(seconds=2))) >= 2

    enviados: list[tuple[str, str, str]] = []
    monkeypatch.setattr(email_mod, "enviar", lambda destino, assunto, corpo: enviados.append((destino, assunto, corpo)))
    real = ligacoes.itens_do_dia
    monkeypatch.setattr(ligacoes, "itens_do_dia", lambda quando: real(quando, contact_id=cid))
    # Simulação: nada sai.
    ctx = _ctx(aplicar=False)
    ligacoes.entregar_fila_ligacoes(ctx)
    assert enviados == [] and ctx.lidos == 2 and ctx.gravados == 0
    ctx = _ctx()
    ligacoes.entregar_fila_ligacoes(ctx)
    [(destino, assunto, corpo)] = enviados
    assert destino == "central.teste@example.org" and assunto.endswith("(2)") and ctx.gravados == 2
    assert corpo.index("Pediu cancelamento e aceitou conversar") < corpo.index("Solicitação sem retorno pela segunda vez")
    assert "CONTATO DE TESTE" in corpo and "000123" in corpo and "(novo)" in corpo
    assert "contato.teste@example.org" not in corpo and "Mensagem de teste" not in corpo and cid not in corpo
    assert cancelamento not in corpo and sem_retorno not in corpo  # o id da área não serve à Central: vai o protocolo
    log = _um("SELECT detalhes FROM evento_log WHERE tipo = 'fila_ligacoes_entregue' ORDER BY id DESC LIMIT 1")
    assert '"itens": 2' in str(log.detalhes) and "CONTATO" not in str(log.detalhes)


def test_fila_de_ligacoes_sem_destino_sem_smtp_e_com_falha(rd, monkeypatch):
    from app.config import get_settings
    from app.integracoes import email as email_mod
    from app.integracoes.email import EmailError
    from app.jobs import ligacoes

    item = {"motivo": "sem_retorno_2", "nome": "CONTATO DE TESTE", "num_contato": "000123", "tipo": "Outro assunto",
            "protocolo": None, "desde": "27/11/2026", "novo": None}
    monkeypatch.setattr(ligacoes, "PAUSA_S", 0.0)
    enviados: list[str] = []
    monkeypatch.setattr(email_mod, "enviar", lambda destino, assunto, corpo: enviados.append(destino))

    # Fila vazia: nada a fazer, sem erro.
    monkeypatch.setattr(ligacoes, "itens_do_dia", lambda agora: [])
    ctx = _ctx()
    ligacoes.entregar_fila_ligacoes(ctx)
    assert (ctx.lidos, ctx.erros, enviados) == (0, 0, [])

    monkeypatch.setattr(ligacoes, "itens_do_dia", lambda agora: [item])
    # Sem CENTRAL_EMAIL: não vai para lugar nenhum.
    monkeypatch.setattr(get_settings(), "central_email", None)
    ctx = _ctx()
    ligacoes.entregar_fila_ligacoes(ctx)
    assert enviados == [] and ctx.erros == 1 and ctx.gravados == 0
    monkeypatch.setattr(get_settings(), "central_email", "central.teste@example.org")
    # SMTP simulado em staging: não marca como entregue (P-27).
    monkeypatch.setattr(get_settings(), "app_env", "staging")
    ctx = _ctx()
    ligacoes.entregar_fila_ligacoes(ctx)
    assert enviados == [] and ctx.erros == 1 and ctx.gravados == 0
    monkeypatch.setattr(get_settings(), "app_env", "test")

    # Falha transitória: três tentativas na rodada e erro registrado, sem dado pessoal.
    tentativas: list[int] = []

    def falhar(destino, assunto, corpo):
        tentativas.append(1)
        raise EmailError("fora", codigo="smtp_indisponivel")

    monkeypatch.setattr(email_mod, "enviar", falhar)
    ctx = _ctx()
    ligacoes.entregar_fila_ligacoes(ctx)
    assert len(tentativas) == 3 and ctx.gravados == 0 and "smtp_indisponivel" in (ctx.erro_sistemico or "")
    log = _um("SELECT severidade, detalhes FROM evento_log WHERE tipo = 'fila_ligacoes_falhou' ORDER BY id DESC LIMIT 1")
    assert log.severidade == "erro" and "CONTATO" not in str(log.detalhes)

    # Destinatário recusado: definitivo, uma tentativa só.
    tentativas.clear()

    def recusar(destino, assunto, corpo):
        tentativas.append(1)
        raise EmailError("recusado", codigo="destinatario_recusado", permanente=True)

    monkeypatch.setattr(email_mod, "enviar", recusar)
    ligacoes.entregar_fila_ligacoes(_ctx())
    assert len(tentativas) == 1
