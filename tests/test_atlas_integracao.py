"""Atlas de anatomia — apontamento de erro com MySQL REAL (migrações 000–021; ADR-0029, ADR-0031).

Rodar com TESTE_DB_* (usuário da aplicação, `apm_area`): prova que o INSERT do
schema basta (nenhum GRANT novo), que a tabela é imutável para a aplicação, que
os CHECKs são a rede de proteção e que o limite por contagem é exato sob
concorrência (ADR-0020). Cada teste usa contatos novos.

Os ensaios com a credencial administrativa (reaplicar a `sql/020` e a `sql/021`,
scripts do operador) precisam de `TESTE_ADMIN_PASS` (banco descartável; usuário
`TESTE_ADMIN_USER` ou root); sem ela, são pulados — nunca apontam para produção.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.mysql

RAIZ = Path(__file__).resolve().parents[1]
VERSAO = "0123456789abcdef"
ROTA = "/api/v1/atlas/apontamentos"


def _agora() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _db():
    from app.database import session_scope

    return session_scope()


@pytest.fixture(autouse=True)
def ambiente(monkeypatch):
    from app import flags, prontidao

    estado = {"atlas_anatomia": True, "lgpd_consentimentos": True}
    flags.limpar_cache()
    prontidao.limpar_cache()
    monkeypatch.setattr(flags, "_ler_tabela", lambda: estado)
    yield estado
    flags.limpar_cache()
    prontidao.limpar_cache()


def _cid() -> str:
    """Contato novo, com a linha de `associado` (serializa os apontamentos do associado)."""
    cid = str(uuid.uuid4())
    with _db() as db:
        db.execute(text(
            "INSERT INTO associado (contact_id, sub_hash, primeiro_acesso_em, ultimo_acesso_em) "
            "VALUES (:c, :h, :agora, :agora)"), {"c": cid, "h": secrets.token_hex(32), "agora": _agora()})
    return cid


def _um(sql: str, **parametros):
    with _db() as db:
        return db.execute(text(sql), parametros).first()


def _todas(sql: str, **parametros):
    with _db() as db:
        return db.execute(text(sql), parametros).all()


def _contar(cid: str) -> int:
    return int(_um("SELECT COUNT(*) AS n FROM atlas_apontamento WHERE contact_id = :c", c=cid).n)


def _apontar(cid: str, **extra) -> int:
    from app.dominio import atlas

    campos = dict(contact_id=cid, sub_hash=secrets.token_hex(32), estrutura="FMA24474", tipo="nome",
                  comentario=None, versao=VERSAO)
    return atlas.apontar(**{**campos, **extra})


_SQL_INSERIR_BRUTO = (
    "INSERT INTO atlas_apontamento (criado_em, contact_id, sub_hash, estrutura_id, corpo, tipo, comentario, "
    " versao_conteudo, request_id) VALUES (:criado_em, :c, :h, :e, :corpo, :t, :comentario, :v, :r)")
# Como a aplicação ANTERIOR à `sql/021` grava: sem a coluna `corpo`.
_SQL_INSERIR_SEM_CORPO = (
    "INSERT INTO atlas_apontamento (criado_em, contact_id, sub_hash, estrutura_id, tipo, comentario, "
    " versao_conteudo, request_id) VALUES (:criado_em, :c, :h, :e, :t, :comentario, :v, :r)")


def _inserir_bruto(cid: str, **extra) -> None:
    """INSERT direto, sem o domínio: para os CHECKs e para linhas com data antiga."""
    valores = {"criado_em": _agora(), "c": cid, "h": secrets.token_hex(32), "e": "FMA24474", "corpo": "m",
               "t": "nome", "comentario": None, "v": VERSAO, "r": None, **extra}
    with _db() as db:
        db.execute(text(_SQL_INSERIR_BRUTO), valores)


# ------------------------------------------------------- esquema e grants
def test_tabela_tem_as_colunas_e_os_indices_da_020_e_da_021():
    colunas = {r.COLUMN_NAME: (r.COLUMN_TYPE, r.IS_NULLABLE) for r in _todas(
        "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS "
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atlas_apontamento'")}
    assert colunas == {
        "id": ("bigint unsigned", "NO"), "criado_em": ("datetime(6)", "NO"), "contact_id": ("char(36)", "NO"),
        "sub_hash": ("char(64)", "NO"), "estrutura_id": ("varchar(16)", "NO"), "corpo": ("char(1)", "NO"),
        "tipo": ("varchar(8)", "NO"),
        "comentario": ("varchar(500)", "YES"), "versao_conteudo": ("char(16)", "NO"),
        "request_id": ("char(16)", "YES"),
    }
    assert "cpf" not in " ".join(colunas).lower()
    indices: dict[str, list[str]] = {}
    for r in _todas("SELECT INDEX_NAME, COLUMN_NAME FROM information_schema.STATISTICS "
                    "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atlas_apontamento' "
                    "ORDER BY INDEX_NAME, SEQ_IN_INDEX"):
        indices.setdefault(r.INDEX_NAME, []).append(r.COLUMN_NAME)
    assert indices == {"PRIMARY": ["id"], "ix_atlas_apontamento_contato": ["contact_id", "criado_em"],
                       "ix_atlas_apontamento_estrutura": ["estrutura_id", "criado_em"]}
    # `corpo` nasce 'm' (as linhas anteriores e a aplicação anterior são do masculino) e fica logo
    # depois da estrutura; os CHECKs da 021 substituem o da estrutura e acrescentam os do corpo.
    corpo = _um("SELECT COLUMN_DEFAULT AS padrao, ORDINAL_POSITION AS posicao FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atlas_apontamento' AND COLUMN_NAME = 'corpo'")
    estrutura = _um("SELECT ORDINAL_POSITION AS posicao FROM information_schema.COLUMNS "
                    "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atlas_apontamento' "
                    "AND COLUMN_NAME = 'estrutura_id'")
    assert corpo.padrao == "m" and int(corpo.posicao) == int(estrutura.posicao) + 1
    checks = {r[0] for r in _todas(
        "SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() "
        "AND TABLE_NAME = 'atlas_apontamento' AND CONSTRAINT_TYPE = 'CHECK'")}
    assert {"ck_atlas_apontamento_estrutura_id", "ck_atlas_apontamento_corpo",
            "ck_atlas_apontamento_corpo_estrutura"} <= checks
    assert "ck_atlas_apontamento_estrutura" not in checks


def test_apontamento_e_so_insert_para_a_aplicacao_e_o_db_check_fica_conforme():
    from app.config import get_settings
    from scripts import db_check

    cid = _cid()
    _apontar(cid, comentario="Comentário de teste.")
    recusados = [
        "UPDATE atlas_apontamento SET comentario = 'outro texto' WHERE contact_id = :c",
        "UPDATE atlas_apontamento SET tipo = 'outro' WHERE contact_id = :c",
        "UPDATE atlas_apontamento SET corpo = 'f' WHERE contact_id = :c",
        "UPDATE atlas_apontamento SET contact_id = UUID() WHERE contact_id = :c",
        "DELETE FROM atlas_apontamento WHERE contact_id = :c",
    ]
    for sql in recusados:
        with pytest.raises(DBAPIError) as erro:
            with _db() as db:
                db.execute(text(sql), {"c": cid})
        assert "denied" in str(erro.value).lower(), sql
    assert _contar(cid) == 1

    # A `sql/020` e a `sql/021` não concedem nada: os grants reais continuam conformes e sem a tabela.
    grants = [r[0] for r in _todas("SHOW GRANTS")]
    usuario = str(_um("SELECT CURRENT_USER() AS u").u)
    schema = get_settings().db_name
    assert db_check.avaliar_grants(grants, schema, usuario) == []
    assert "atlas_apontamento" not in db_check.grants_de_update(grants, schema)
    assert "atlas_apontamento" not in db_check.TABELAS_COM_UPDATE
    assert not any("atlas_apontamento" in g for g in grants)
    tabelas = {r[0] for r in _todas("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")}
    assert "atlas_apontamento" in tabelas and db_check.avaliar_allowlist(grants, schema, tabelas, usuario) == []


@pytest.mark.parametrize("extra", [
    {"e": "fma24474"},                          # minúsculas
    {"e": "FMA"},                               # sem dígito
    {"e": "24474"},
    {"e": "FMA2447A"},
    {"e": "FMA24474\n"},                        # o `$` do banco aceitaria a quebra de linha no fim
    {"e": "FMA12345678"},                       # FMA tem até 7 dígitos
    {"e": "UBERON0000995"},                     # UBERON só no corpo feminino (o padrão é o masculino)
    {"e": "UBERON0000995", "corpo": "m"},
    {"e": "UBERON995", "corpo": "f"},           # UBERON tem 7 dígitos
    {"e": "UBERON00009950", "corpo": "f"},
    {"e": "uberon0000995", "corpo": "f"},
    {"e": "UBERON0000995\n", "corpo": "f"},
    {"e": "CL0000057", "corpo": "f"},           # outra ontologia
    {"e": "FMAUBERON0000995", "corpo": "f"},
    {"corpo": "F"},                             # a coluna é _ci: o CHECK compara em binário
    {"corpo": "x"},
    {"corpo": ""},
    {"corpo": " "},
    {"corpo": None},
    {"t": "imagem"},                            # tipo fora do catálogo
    {"t": ""},
    {"t": "NOME"},                              # a coluna é _ci: o CHECK compara em binário
    {"t": "nome "},
    {"v": "0123456789ABCDEF"},                  # versão fora do padrão
    {"v": "0123456789abcde"},
    {"comentario": ""},                         # vazio é NULL, nunca ''
    {"comentario": "   "},
    {"comentario": "CPF 123.456.789-09"},       # CPF nunca (ADR-0014)
    {"comentario": "documento 12345678909"},
    {"comentario": "sino \x07 aqui"},           # controle além da quebra de linha
    {"comentario": "tab\taqui"},
    {"comentario": "retorno\r\nde carro"},
    {"h": "x" * 64},
    {"c": "NAO-E-GUID-NAO-E-GUID-NAO-E-GUID-123"},
    {"r": "REQUESTIDREQUEST"},
])
def test_checks_do_banco_sao_a_rede_de_protecao(extra):
    cid = _cid()
    with pytest.raises(DBAPIError):
        _inserir_bruto(cid, **extra)
    assert _contar(cid) == 0


def test_banco_aceita_o_que_o_dominio_grava():
    cid = _cid()
    for n, comentario in enumerate((None, "Uma linha.", "Duas\nlinhas, com acento: fêmur.", "x" * 500,
                                    "pressão 120/80 e 3 vasos")):
        _inserir_bruto(cid, e=f"FMA{n + 1}", comentario=comentario, r="a" * 16)
    _inserir_bruto(cid, e="FMA1234567", t="modelo")
    # Corpo feminino: FMA ou UBERON; o mesmo identificador FMA cabe nos dois corpos.
    _inserir_bruto(cid, e="UBERON0000995", corpo="f")
    _inserir_bruto(cid, e="UBERON9999999", corpo="f", t="texto")
    _inserir_bruto(cid, e="FMA1", corpo="f")
    assert _contar(cid) == 9
    # A aplicação anterior à `sql/021` não cita a coluna: a linha entra como do masculino.
    with _db() as db:
        db.execute(text(_SQL_INSERIR_SEM_CORPO), {
            "criado_em": _agora(), "c": cid, "h": secrets.token_hex(32), "e": "FMA2000", "t": "nome",
            "comentario": None, "v": VERSAO, "r": None})
    assert _um("SELECT corpo FROM atlas_apontamento WHERE contact_id = :c AND estrutura_id = 'FMA2000'",
               c=cid).corpo == "m"
    assert _contar(cid) == 10
    with pytest.raises(DBAPIError):  # 501 caracteres não cabem (sql_mode estrito)
        _inserir_bruto(cid, e="FMA99", comentario="x" * 501)


# -------------------------------------------------------- gravar e contar
def test_apontar_grava_a_linha_com_o_comentario_normalizado():
    from app.dominio import atlas

    cid = _cid()
    sub_hash = secrets.token_hex(32)
    antes = _agora()
    novo = _apontar(cid, sub_hash=sub_hash, estrutura="FMA7088", tipo="texto",
                    comentario="  O texto fala do\r\n   rim   errado.  ", request_id="c" * 16)
    linha = _um("SELECT * FROM atlas_apontamento WHERE id = :i", i=novo)
    assert (linha.contact_id, linha.sub_hash, linha.estrutura_id, linha.tipo) == (cid, sub_hash, "FMA7088", "texto")
    assert linha.corpo == "m"
    assert linha.comentario == "O texto fala do\nrim errado." and linha.versao_conteudo == VERSAO
    assert linha.request_id == "c" * 16
    assert antes - timedelta(seconds=1) <= linha.criado_em <= _agora() + timedelta(seconds=1)  # UTC
    assert _um("SELECT comentario FROM atlas_apontamento WHERE id = :i",
               i=_apontar(cid, comentario="   ")).comentario is None
    with pytest.raises(atlas.ApontamentoInvalido):
        _apontar(cid, estrutura="FMA1", comentario="meu CPF: 123.456.789-09")
    assert _contar(cid) == 2
    # Corpo feminino, com identificador da UBERON (16 caracteres não cabiam na coluna da 020).
    novo = _apontar(cid, estrutura="UBERON0000995", corpo="f", tipo="modelo")
    linha = _um("SELECT estrutura_id, corpo, tipo FROM atlas_apontamento WHERE id = :i", i=novo)
    assert (linha.estrutura_id, linha.corpo, linha.tipo) == ("UBERON0000995", "f", "modelo")
    with pytest.raises(atlas.ApontamentoInvalido):
        _apontar(cid, estrutura="UBERON0000995", corpo="m")
    assert _contar(cid) == 3


def test_limite_por_contagem_dez_em_24h_e_um_por_estrutura_e_tipo():
    from app.dominio import atlas

    cid = _cid()
    # O que saiu da janela móvel de 24 h não conta — nem para o teto, nem para a repetição.
    for n in range(10):
        _inserir_bruto(cid, e=f"FMA{n + 1}", criado_em=_agora() - timedelta(hours=24, minutes=1))
    for n in range(10):
        _apontar(cid, estrutura=f"FMA{n + 1}")
    assert _contar(cid) == 20
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(cid, estrutura="FMA500")
    assert erro.value.motivo == "diario" and erro.value.mensagem == atlas.MENSAGEM_TETO
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(cid, estrutura="FMA1")  # repetido E no teto: a repetição é o motivo mais útil
    assert erro.value.motivo == "repetido" and _contar(cid) == 20

    # Outro associado: o teto deste não o afeta; repetição vale por (associado, estrutura, tipo).
    outro = _cid()
    _apontar(outro, estrutura="FMA1")
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(outro, estrutura="FMA1", comentario="de novo")
    assert erro.value.motivo == "repetido"
    _apontar(outro, estrutura="FMA1", tipo="modelo")
    _apontar(outro, estrutura="FMA2")
    assert _contar(outro) == 3
    # Linha dentro da janela (23 h) ainda conta.
    terceiro = _cid()
    _inserir_bruto(terceiro, e="FMA9", criado_em=_agora() - timedelta(hours=23))
    with pytest.raises(atlas.LimiteApontamentos):
        _apontar(terceiro, estrutura="FMA9")


def test_repeticao_conta_por_corpo_e_o_teto_soma_os_dois():
    """ADR-0031: a mesma estrutura tem ficha própria em cada corpo; o teto diário é do associado."""
    from app.dominio import atlas

    cid = _cid()
    _apontar(cid, estrutura="FMA17558")
    _apontar(cid, estrutura="FMA17558", corpo="f")  # mesmo identificador, outro corpo: vale
    for corpo in ("m", "f"):
        with pytest.raises(atlas.LimiteApontamentos) as erro:
            _apontar(cid, estrutura="FMA17558", corpo=corpo, comentario="de novo")
        assert erro.value.motivo == "repetido"
    for n in range(8):
        _apontar(cid, estrutura=f"UBERON{n + 1:07d}" if n % 2 else f"FMA{n + 1}", corpo="f")
    assert _contar(cid) == 10
    with pytest.raises(atlas.LimiteApontamentos) as erro:
        _apontar(cid, estrutura="FMA900")
    assert erro.value.motivo == "diario"
    assert {(r.corpo, int(r.n)) for r in _todas(
        "SELECT corpo, COUNT(*) AS n FROM atlas_apontamento WHERE contact_id = :c GROUP BY corpo", c=cid)} == {
        ("m", 1), ("f", 9)}


def _em_paralelo(alvos) -> list[str]:
    """Roda as funções ao mesmo tempo (uma conexão cada) e devolve o desfecho de cada uma."""
    from app.dominio import atlas

    largada = threading.Barrier(len(alvos))
    desfechos: list[str] = []
    trava = threading.Lock()

    def rodar(alvo) -> None:
        largada.wait(timeout=10)
        try:
            alvo()
            desfecho = "gravou"
        except atlas.LimiteApontamentos as exc:
            desfecho = exc.motivo
        except Exception as exc:  # noqa: BLE001 — o teste confere que não houve outro desfecho
            desfecho = f"erro:{type(exc).__name__}"
        with trava:
            desfechos.append(desfecho)

    tarefas = [threading.Thread(target=rodar, args=(alvo,)) for alvo in alvos]
    for tarefa in tarefas:
        tarefa.start()
    for tarefa in tarefas:
        tarefa.join(timeout=30)
    return sorted(desfechos)


def test_limite_e_exato_com_requisicoes_simultaneas():
    """ADR-0020: a linha do associado travada põe as gravações em fila; nenhuma passa do teto."""
    cid = _cid()
    mesmos = _em_paralelo([lambda: _apontar(cid) for _ in range(6)])
    assert mesmos == ["gravou"] + ["repetido"] * 5 and _contar(cid) == 1

    cid = _cid()
    distintos = _em_paralelo([lambda n=n: _apontar(cid, estrutura=f"FMA{n + 1}") for n in range(14)])
    assert distintos == ["diario"] * 4 + ["gravou"] * 10 and _contar(cid) == 10


# --------------------------------------------------------------------- API
@pytest.fixture
def api(monkeypatch):
    from fastapi.testclient import TestClient

    from app.api.v1 import atlas as rota
    from app.csrf import exigir_csrf
    from app.limites import LimiteJanela
    from app.main import app
    from app.session_guard import Associado, require_associado

    cid = _cid()
    associado = Associado(sub="sub-" + cid[:8], contact_id=cid, nome="Contato de Teste", email=None, cpf_mask=None,
                          auth_at=int(time.time()), amr=("pwd",), idp_auth_time=int(time.time()))
    app.dependency_overrides[require_associado] = lambda: associado
    app.dependency_overrides[exigir_csrf] = lambda: None
    monkeypatch.setattr(rota, "_limite_apontamento", LimiteJanela(1000, 60))
    try:
        yield TestClient(app, base_url="https://minha.apm.org.br"), cid, associado
    finally:
        app.dependency_overrides.clear()


def _linhas_uso(cid: str):
    return _todas("SELECT acao, entidade, entidade_id, origem, request_id, detalhes FROM evento_uso "
                  "WHERE contact_id = :c ORDER BY id", c=cid)


def test_api_aponta_grava_registra_uso_e_aplica_os_limites(api, ambiente):
    from app import audit, flags

    c, cid, associado = api
    r = c.post(ROTA, json={"estrutura": "FMA24474", "tipo": "modelo", "versao": VERSAO,
                           "comentario": " A peça destacada é a tíbia,\r\nnão o fêmur. "})
    assert r.status_code == 201 and set(r.json()) == {"id"}
    linha = _um("SELECT * FROM atlas_apontamento WHERE id = :i", i=r.json()["id"])
    assert (linha.contact_id, linha.estrutura_id, linha.tipo) == (cid, "FMA24474", "modelo")
    assert linha.comentario == "A peça destacada é a tíbia,\nnão o fêmur."
    assert linha.sub_hash == audit.hash_sub(associado.sub) and linha.request_id == r.headers["x-request-id"]

    # evento_uso depois do commit: só o tipo; a estrutura e o comentário ficam fora (ADR-0029).
    [evento] = _linhas_uso(cid)
    assert (evento.acao, evento.entidade, evento.entidade_id, evento.origem) == (
        "atlas_erro_apontar", "atlas_apontamento", None, "servidor")
    assert evento.request_id == linha.request_id
    detalhes = str(evento.detalhes)
    assert "modelo" in detalhes and "FMA" not in detalhes and "tíbia" not in detalhes
    assert json.loads(detalhes) == {"tipo": "modelo", "corpo": "m"} and linha.corpo == "m"

    # Repetição do mesmo (estrutura, tipo): 429 sem linha nova e sem evento novo.
    r = c.post(ROTA, json={"estrutura": "FMA24474", "tipo": "modelo", "versao": VERSAO})
    assert r.status_code == 429 and r.json()["erro"] == "limite_negocio"
    assert r.json()["detalhes"] == [{"campo": "limite", "mensagem": "repetido"}]
    # Corpo feminino: a mesma estrutura e o mesmo tipo são outro apontamento; UBERON é aceito.
    r = c.post(ROTA, json={"estrutura": "FMA24474", "corpo": "f", "tipo": "modelo", "versao": VERSAO})
    assert r.status_code == 201
    r = c.post(ROTA, json={"estrutura": "UBERON0000995", "corpo": "f", "tipo": "texto", "versao": VERSAO})
    assert r.status_code == 201
    linha_f = _um("SELECT estrutura_id, corpo FROM atlas_apontamento WHERE id = :i", i=r.json()["id"])
    assert (linha_f.estrutura_id, linha_f.corpo) == ("UBERON0000995", "f")
    assert json.loads(str(_linhas_uso(cid)[-1].detalhes)) == {"tipo": "texto", "corpo": "f"}
    assert "UBERON" not in str(_linhas_uso(cid))
    r = c.post(ROTA, json={"estrutura": "UBERON0000995", "tipo": "texto", "versao": VERSAO})
    assert r.status_code == 400 and r.json()["erro"] == "entrada_invalida"  # UBERON fora do feminino
    # Teto diário (somando os dois corpos).
    for n in range(7):
        assert c.post(ROTA, json={"estrutura": f"FMA{n + 1}", "tipo": "nome", "versao": VERSAO}).status_code == 201
    r = c.post(ROTA, json={"estrutura": "FMA500", "tipo": "nome", "versao": VERSAO})
    assert r.status_code == 429 and r.json()["detalhes"] == [{"campo": "limite", "mensagem": "diario"}]
    assert _contar(cid) == 10 and len(_linhas_uso(cid)) == 10
    # Corpo inválido: 400 antes do banco.
    assert c.post(ROTA, json={"estrutura": "FMA1", "tipo": "nome", "versao": VERSAO, "extra": 1}).status_code == 400

    # Flag desligada: 404 `recurso_desligado`, nada gravado.
    ambiente["atlas_anatomia"] = False
    flags.limpar_cache()
    r = c.post(ROTA, json={"estrutura": "FMA600", "tipo": "nome", "versao": VERSAO})
    assert r.status_code == 404 and r.json()["erro"] == "recurso_desligado" and _contar(cid) == 10


# -------------------------------------------------- exportação do titular
def test_exportacao_do_titular_inclui_os_apontamentos():
    from app.dominio import titular

    cid = _cid()
    _apontar(cid, estrutura="FMA24474", tipo="nome", comentario="Lado trocado.")
    _apontar(cid, estrutura="FMA7088", tipo="modelo")
    _apontar(cid, estrutura="UBERON0000995", corpo="f", tipo="texto")
    outro = _cid()
    _apontar(outro, estrutura="FMA1", comentario="De outra pessoa.")

    dados = titular.exportar(contact_id=cid, sub_hash=secrets.token_hex(32)).dados
    assert "apontamentos_atlas" in titular.GRUPOS_EXPORTADOS
    apontamentos = dados["apontamentos_atlas"]
    assert {(a["estrutura"], a["corpo"], a["tipo"], a["comentario"]) for a in apontamentos} == {
        ("FMA24474", "m", "nome", "Lado trocado."), ("FMA7088", "m", "modelo", None),
        ("UBERON0000995", "f", "texto", None)}
    assert all(set(a) == {"estrutura", "corpo", "tipo", "comentario", "versao_conteudo", "criado_em"}
               for a in apontamentos)
    assert all(a["versao_conteudo"] == VERSAO and re.fullmatch(r"20\d\d-\d\d-\d\dT[\d:.]+Z", a["criado_em"])
               for a in apontamentos)
    bruto = str(dados)
    assert "De outra pessoa." not in bruto and cid not in bruto and "sub_hash" not in bruto
    assert titular.exportar(contact_id=outro, sub_hash=secrets.token_hex(32)).dados["apontamentos_atlas"][0][
        "comentario"] == "De outra pessoa."


# ---------------------------------------------- operador (credencial admin)
def _admin():
    import pymysql

    senha = os.environ.get("TESTE_ADMIN_PASS")
    if not senha:
        pytest.skip("defina TESTE_ADMIN_PASS (banco descartável) para ensaiar a sql/020 e os scripts do operador")
    return pymysql.connect(host=os.environ["TESTE_DB_HOST"], user=os.environ.get("TESTE_ADMIN_USER", "root"),
                           password=senha, database=os.environ.get("TESTE_DB_NAME", "area_associado"),
                           charset="utf8mb4", autocommit=True)


def _comandos(arquivo: Path) -> list[str]:
    linhas = [linha for linha in arquivo.read_text(encoding="utf-8").splitlines()
              if not linha.lstrip().startswith("--")]
    comandos = [c.strip() for c in "\n".join(linhas).split(";") if c.strip()]
    # `USE area_associado`: a conexão do teste já está no banco descartável.
    return [c for c in comandos if not c.upper().startswith("USE ")]


def _rodar(arquivo: Path, preparo: tuple[str, ...] = ()) -> list[tuple[list[str], list[tuple]]]:
    """Roda o arquivo como o operador. Devolve [(colunas, linhas)] de cada comando com resultado."""
    con = _admin()
    try:
        saidas: list[tuple[list[str], list[tuple]]] = []
        with con.cursor() as cur:
            for comando in (*preparo, *_comandos(arquivo)):
                cur.execute(comando)
                if cur.description:
                    saidas.append(([d[0] for d in cur.description], list(cur.fetchall())))
        return saidas
    finally:
        con.close()


def test_sql_020_e_reaplicavel_e_nao_concede_nada():
    _admin().close()  # pula cedo sem a credencial administrativa
    cid = _cid()
    _apontar(cid)
    migracao = RAIZ / "sql" / "020_atlas_apontamento.sql"
    corpo = "\n".join(_comandos(migracao)).upper()
    assert "GRANT" not in corpo and "ALTER TABLE" not in corpo and "DROP" not in corpo and "INSERT" not in corpo
    assert "CREATE TABLE IF NOT EXISTS `ATLAS_APONTAMENTO`" in corpo
    antes = _um("SHOW CREATE TABLE atlas_apontamento")[1]
    grants_antes = sorted(r[0] for r in _todas("SHOW GRANTS"))
    for _ in range(2):
        assert _rodar(migracao) == []
    depois = _um("SHOW CREATE TABLE atlas_apontamento")[1]
    assert depois.split("AUTO_INCREMENT=")[0] == antes.split("AUTO_INCREMENT=")[0]
    assert sorted(r[0] for r in _todas("SHOW GRANTS")) == grants_antes and _contar(cid) == 1


def test_sql_021_nao_concede_nada_nao_e_reaplicavel_e_preserva_as_linhas():
    """A 021 é um único ALTER: a segunda execução falha inteira e nada muda."""
    import pymysql

    _admin().close()
    cid = _cid()
    _apontar(cid)
    _apontar(cid, estrutura="UBERON0000995", corpo="f")
    migracao = RAIZ / "sql" / "021_atlas_apontamento_corpo.sql"
    comandos = _comandos(migracao)
    assert len(comandos) == 1 and comandos[0].upper().startswith("ALTER TABLE `ATLAS_APONTAMENTO`")
    corpo = comandos[0].upper()
    assert not re.search(r"\b(GRANT|REVOKE|UPDATE|DELETE|INSERT|TRUNCATE|DROP\s+(TABLE|COLUMN|INDEX))\b", corpo)
    assert "DEFAULT 'M'" in corpo  # linhas e aplicação anteriores: masculino
    antes = _um("SHOW CREATE TABLE atlas_apontamento")[1]
    grants_antes = sorted(r[0] for r in _todas("SHOW GRANTS"))
    with pytest.raises(pymysql.err.OperationalError) as erro:
        _rodar(migracao)
    assert erro.value.args[0] == 3821  # Check constraint 'ck_atlas_apontamento_estrutura' is not found
    depois = _um("SHOW CREATE TABLE atlas_apontamento")[1]
    assert depois.split("AUTO_INCREMENT=")[0] == antes.split("AUTO_INCREMENT=")[0]
    assert sorted(r[0] for r in _todas("SHOW GRANTS")) == grants_antes and _contar(cid) == 2


def test_script_do_operador_lista_por_estrutura_sem_identificar_o_autor():
    _admin().close()
    estrutura = f"FMA{secrets.randbelow(9_000_000) + 1_000_000}"  # só deste teste
    cid, outro = _cid(), _cid()
    hash_a, hash_b = secrets.token_hex(32), secrets.token_hex(32)
    _apontar(cid, sub_hash=hash_a, estrutura=estrutura, tipo="nome", comentario="Nome em inglês.")
    _apontar(cid, sub_hash=hash_a, estrutura=estrutura, tipo="texto", comentario="Duas\nlinhas.")
    _apontar(outro, sub_hash=hash_b, estrutura=estrutura, tipo="nome")
    _apontar(outro, sub_hash=hash_b, estrutura="FMA1")
    _apontar(outro, sub_hash=hash_b, estrutura=estrutura, corpo="f", tipo="nome", comentario="No feminino.")

    script = RAIZ / "scripts" / "atlas_apontamentos.sql"
    comandos = "\n".join(_comandos(script)).upper()
    assert not re.search(r"\b(UPDATE|DELETE|INSERT|ALTER|DROP|GRANT|TRUNCATE|REPLACE)\b", comandos)  # só leitura
    resumo, lista = _rodar(script, (f"SET @estrutura = '{estrutura}'",))
    colunas, linhas = resumo
    assert colunas == ["corpo", "estrutura_id", "tipo", "apontamentos", "autores", "com_comentario",
                       "primeiro_em", "ultimo_em", "versoes"]
    assert {(r[0], r[1], r[2], int(r[3]), int(r[4]), int(r[5]), r[8]) for r in linhas} == {
        ("m", estrutura, "nome", 2, 2, 1, VERSAO), ("m", estrutura, "texto", 1, 1, 1, VERSAO),
        ("f", estrutura, "nome", 1, 1, 1, VERSAO)}
    colunas, linhas = lista
    assert colunas == ["criado_em", "corpo", "estrutura_id", "tipo", "comentario", "versao_conteudo", "autor"]
    assert len(linhas) == 4 and {r[2] for r in linhas} == {estrutura}
    assert [r[1] for r in linhas] == ["f", "m", "m", "m"]  # agrupado por corpo
    assert {r[6] for r in linhas} == {hash_a[:8], hash_b[:8]}
    assert {r[4] for r in linhas} == {"Nome em inglês.", "Duas\nlinhas.", None, "No feminino."}
    # Recorte por corpo.
    resumo_f, lista_f = _rodar(script, (f"SET @estrutura = '{estrutura}'", "SET @corpo = 'f'"))
    assert [(r[0], r[2], int(r[3])) for r in resumo_f[1]] == [("f", "nome", 1)]
    assert [(r[1], r[4]) for r in lista_f[1]] == [("f", "No feminino.")]
    bruto = str(resumo) + str(lista)
    assert cid not in bruto and outro not in bruto and hash_a not in bruto and hash_b not in bruto

    # Sem filtro, lista tudo; com data futura, nada.
    _, lista = _rodar(script)
    assert len(lista[1]) >= 5 and {estrutura, "FMA1"} <= {r[2] for r in lista[1]}
    _, lista = _rodar(script, ("SET @desde = '2999-01-01'",))
    assert lista[1] == []


def test_conferencia_da_retencao_conta_os_apontamentos_alem_do_prazo():
    _admin().close()
    cid = _cid()
    _inserir_bruto(cid, e="FMA77", comentario="Antigo.", criado_em=_agora() - timedelta(days=800))
    _apontar(cid, estrutura="FMA78")
    script = RAIZ / "scripts" / "retencao.sql"
    assert not [c for c in _comandos(script) if c.upper().startswith("DELETE")]  # purga só descomentada à mão
    saidas = _rodar(script)
    [(colunas, linhas)] = [s for s in saidas if s[1] and s[1][0][0] == "atlas_apontamento"]
    assert colunas == ["tabela", "purgaveis", "com_comentario"]
    assert int(linhas[0][1]) >= 1 and int(linhas[0][2]) >= 1
    assert _contar(cid) == 2  # conferência não altera nada
