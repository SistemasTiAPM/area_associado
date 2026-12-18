"""API /api/v1, SPA e fluxo stub — sem banco e sem rede (dependências substituídas)."""

from __future__ import annotations

import re

import pytest
from fastapi.testclient import TestClient

BASE = "https://minha.apm.org.br"
TOKEN_STUB = "t" * 40
_PROIBIDAS_NA_SESSAO = ("cpf", "cpf_mask", "email", "sub", "contact_id", "cid", "idt")


class _DbFalso:
    def __init__(self):
        self.execucoes = []

    def execute(self, sql, params=None):
        self.execucoes.append((str(sql), params))

    def commit(self):
        pass

    def rollback(self):
        pass


@pytest.fixture
def ctx(monkeypatch, tmp_path):
    from app import audit, flags, main, spa, uso
    from app.api.v1 import uso as rota_uso
    from app.database import get_session
    from app.dominio import associado as dom
    from app.limites import LimiteJanela

    monkeypatch.setattr(main.settings, "auth_mode", "stub")
    monkeypatch.setattr(main.settings, "dev_stub_token", TOKEN_STUB)

    gravados: list[dict] = []
    monkeypatch.setattr(uso, "_gravar", lambda linhas: gravados.extend(linhas))
    acessos: list[dict] = []
    monkeypatch.setattr(dom, "_executar", lambda p: acessos.append(p))
    isolados: list[dict] = []
    monkeypatch.setattr(audit, "registrar_isolado", lambda request, **kw: isolados.append(kw))
    monkeypatch.setattr(flags, "_ler_tabela", lambda: {"fatura_valor": True, "totalpass": True, "inventada": True})
    flags.limpar_cache()
    monkeypatch.setattr(rota_uso, "_limite_lotes", LimiteJanela(maximo=3, janela_s=60))

    index = tmp_path / "index.html"
    index.write_text('<!doctype html><div id="raiz"></div><script type="module" src="/static/spa/assets/a.js"></script>')
    monkeypatch.setattr(spa, "INDEX", index)
    monkeypatch.setattr(spa, "_cache", None)

    db = _DbFalso()
    main.app.dependency_overrides[get_session] = lambda: db
    cliente = TestClient(main.app, base_url=BASE)
    yield {"c": cliente, "gravados": gravados, "acessos": acessos, "isolados": isolados, "db": db, "spa": spa}
    main.app.dependency_overrides.clear()
    flags.limpar_cache()


def entrar(c: TestClient, cpf: str = "12345678901", tipo: str = "Efetivo", nome: str = "TELMA NOGUEIRA DA SILVA"):
    r = c.get("/auth/login", params={"next": "/area/perfil"})
    assert r.status_code == 200
    csrf = re.search(r'name="csrf" value="([^"]+)"', r.text).group(1)
    r = c.post("/auth/login", data={"csrf": csrf, "token": TOKEN_STUB, "nome": nome, "email": "t@x.org",
                                    "cpf": cpf, "tipo": tipo, "next": "/area/perfil"}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/area/perfil"
    return csrf


def _cabecalhos(csrf: str, **extra: str) -> dict[str, str]:
    return {"X-CSRF-Token": csrf, "Sec-Fetch-Site": "same-origin", **extra}


def test_csrf_nasce_no_login_e_static_nao_reemite_cookie(ctx):
    """Corrida de 2026-10-20: a resposta de uma fonte baixada em paralelo regravava o
    cookie com a sessão de antes de /api/v1/sessao, sem o CSRF, e o PUT seguinte dava 403."""
    from app.config import get_settings

    c = ctx["c"]
    nome = get_settings().session_cookie_name
    entrar(c)
    apos_login = c.cookies.get(nome)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    c.cookies.clear()
    c.cookies.set(nome, apos_login)  # cookie "atrasado", anterior à leitura da sessão
    assert c.get("/api/v1/sessao").json()["csrf"] == csrf
    r = c.get("/static/style.css")
    assert r.status_code == 200 and "set-cookie" not in r.headers


# ------------------------------------------------------------------ sem sessão
def test_api_sem_sessao_responde_401_json_sem_redirecionar(ctx):
    r = ctx["c"].get("/api/v1/sessao", follow_redirects=False)
    assert r.status_code == 401
    assert r.json()["erro"] == "nao_autenticado" and r.json()["request_id"] == r.headers["X-Request-Id"]


def test_post_api_sem_sessao_e_401_nao_403(ctx):
    r = ctx["c"].post("/api/v1/uso", json={"eventos": [{"acao": "pagina_ver", "entidade": "rota"}]},
                      headers={"Sec-Fetch-Site": "same-origin"})
    assert r.status_code == 401


def test_area_sem_sessao_redireciona_para_login_com_next_seguro(ctx):
    r = ctx["c"].get("/area/beneficios", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/auth/login?next=/area/beneficios"


def test_rota_api_inexistente_e_404_json_e_html_fora_da_api(ctx):
    assert ctx["c"].get("/api/v1/nada").json()["erro"] == "nao_encontrado"
    r = ctx["c"].get("/nada")
    assert r.status_code == 404 and r.headers["content-type"].startswith("text/html")


# ------------------------------------------------------------ sessão / contrato
def test_sessao_entrega_contrato_sem_dado_pessoal(ctx):
    entrar(ctx["c"])
    r = ctx["c"].get("/api/v1/sessao")
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    corpo = r.json()
    assert corpo["associado"] == {"nome": "Telma Nogueira da Silva", "nome_exibicao": "Telma", "iniciais": "TS",
                                  "tipo": "Efetivo", "status": "Ativo", "tem_foto": False,
                                  "foto_versao": None}
    assert corpo["stub"] is True and corpo["rota_inicial"] == "/area" and corpo["csrf"]
    assert corpo["config"] == {"whatsapp": "551131886200", "show_whatsapp": True, "animations": True}
    texto = r.text
    for chave in _PROIBIDAS_NA_SESSAO:
        assert f'"{chave}"' not in texto, chave
    assert "12345678901" not in texto and "456.789" not in texto and "t@x.org" not in texto


def test_flags_forcadas_vencem_a_tabela_e_desconhecidas_somem(ctx):
    entrar(ctx["c"])
    flags = ctx["c"].get("/api/v1/sessao").json()["flags"]
    assert flags["fatura_valor"] is False  # forçada desligada por padrão
    assert flags["totalpass"] is True
    assert "inventada" not in flags and len(flags) == 18  # 8 da sql/003 + 7 da sql/009 (TI-13) + 1 da sql/016 + 1 da sql/017 + 1 da sql/019


def test_flags_com_banco_fora_ficam_todas_desligadas(ctx, monkeypatch):
    from sqlalchemy.exc import OperationalError

    from app import flags

    def falhar():
        raise OperationalError("SELECT", {}, Exception("down"))

    monkeypatch.setattr(flags, "_ler_tabela", falhar)
    flags.limpar_cache()
    assert not any(flags.flags_efetivas().values())


def test_login_registra_acesso_com_contact_id_e_regenera_sessao(ctx):
    c = ctx["c"]
    csrf_antes = entrar(c)
    assert len(ctx["acessos"]) == 1 and re.fullmatch(r"[0-9a-f-]{36}", ctx["acessos"][0]["contact_id"])
    assert ctx["acessos"][0]["sub_hash"] and "12345678901" not in str(ctx["acessos"])
    assert c.get("/api/v1/sessao").json()["csrf"] != csrf_antes  # fixation: sessão nova após o login


def test_cookie_de_sessao_e_host_prefixado_secure_httponly(ctx):
    r = ctx["c"].get("/auth/login")
    cookie = r.headers["set-cookie"]
    assert cookie.startswith("__Host-area=gAAAA")  # token Fernet
    assert "httponly" in cookie and "secure" in cookie and "samesite=lax" in cookie and "path=/" in cookie


def test_stub_rejeita_tipo_fora_da_lista(ctx):
    c = ctx["c"]
    r = c.get("/auth/login")
    csrf = re.search(r'name="csrf" value="([^"]+)"', r.text).group(1)
    r = c.post("/auth/login", data={"csrf": csrf, "token": TOKEN_STUB, "cpf": "12345678901", "tipo": "Admin"})
    assert r.status_code == 400


# ---------------------------------------------------------------------- CSRF
@pytest.mark.parametrize("cabecalhos,esperado", [
    ({}, "token"),
    ({"X-CSRF-Token": "errado", "Sec-Fetch-Site": "same-origin"}, "token"),
    ({"Sec-Fetch-Site": "cross-site"}, "sec_fetch_site"),
    ({"Sec-Fetch-Site": "same-site"}, "sec_fetch_site"),
    ({"Origin": "https://evil.example"}, "origin"),
    ({}, "origin_ausente"),
])
def test_csrf_recusa_e_registra(ctx, cabecalhos, esperado):
    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    if esperado in ("sec_fetch_site", "origin"):
        cabecalhos = {"X-CSRF-Token": csrf, **cabecalhos}
    if esperado == "origin_ausente":
        cabecalhos = {"X-CSRF-Token": csrf}  # sem Sec-Fetch-Site e sem Origin
    r = c.post("/api/v1/uso", json={"eventos": [{"acao": "pagina_ver", "entidade": "rota"}]}, headers=cabecalhos)
    assert r.status_code == 403 and r.json()["erro"] == "csrf_invalido"
    assert ctx["isolados"][-1]["tipo"] == "csrf_recusado"
    assert ctx["gravados"] == []


def test_csrf_aceita_origin_publico_sem_sec_fetch(ctx):
    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    r = c.post("/api/v1/uso", json={"eventos": [{"acao": "pagina_ver", "entidade": "rota"}]},
               headers={"X-CSRF-Token": csrf, "Origin": BASE})
    assert r.status_code == 202


def test_content_type_de_formulario_e_recusado(ctx):
    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    r = c.post("/api/v1/uso", content='{"eventos":[]}', headers={**_cabecalhos(csrf), "Content-Type": "text/plain"})
    assert r.status_code == 415 and r.json()["erro"] == "tipo_nao_suportado"


# ---------------------------------------------------------------- analytics
def test_uso_grava_com_identidade_da_sessao_e_sem_texto_livre(ctx):
    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    eventos = [
        {"acao": "pagina_ver", "entidade": "rota", "entidade_id": "/area/perfil"},
        {"acao": "busca_global", "entidade": "rota", "entidade_id": "/area", "detalhes": {"resultados": 3, "termo": "dado"}},
        {"acao": "beneficio_ativar", "entidade": "beneficio"},  # ação de servidor: cliente não pode forjar
        {"acao": "nao_existe", "entidade": "rota"},
    ]
    r = c.post("/api/v1/uso", json={"eventos": eventos}, headers=_cabecalhos(csrf))
    assert r.status_code == 202 and r.json() == {"gravados": 2, "descartados": 2}
    linhas = ctx["gravados"]
    assert {linha["acao"] for linha in linhas} == {"pagina_ver", "busca_global"}
    assert all(linha["origem"] == "ui" and linha["contact_id"] == ctx["acessos"][0]["contact_id"] for linha in linhas)
    assert "termo" not in (linhas[1]["detalhes"] or "")


def test_uso_aceita_a_acao_de_ui_com_todas_as_chaves_do_catalogo():
    """O modelo da rota não pode ser mais estreito que o catálogo.

    Em 17/12/2026 o teto fixo de 8 chaves em `detalhes` fazia a rota recusar com 400 (e, com o evento,
    o lote inteiro) a `atlas_medicao` da v1 do atlas, que leva até 10. O teto agora sai do catálogo.
    """
    from app import uso
    from app.api.v1.uso import EventoUi, LoteUso

    maior = max(len(uso.CATALOGO[nome].detalhes) for nome in uso.ACOES_UI)
    assert uso.DETALHES_CHAVES_UI_MAX >= maior >= 10
    for nome in sorted(uso.ACOES_UI):
        acao = uso.CATALOGO[nome]
        evento = {"acao": nome, "entidade": sorted(acao.entidades)[0], "detalhes": {chave: 1 for chave in acao.detalhes}}
        EventoUi.model_validate(evento)
        LoteUso.model_validate({"eventos": [evento] * uso.LOTE_MAX})
    # O teto continua existindo: um evento com mais chaves do que qualquer ação declara é recusado.
    with pytest.raises(ValueError):
        EventoUi.model_validate(
            {"acao": "pagina_ver", "entidade": "rota", "detalhes": {f"k{i}": 1 for i in range(uso.DETALHES_CHAVES_UI_MAX + 1)}}
        )


def test_uso_grava_a_medicao_completa_do_atlas(ctx):
    import json

    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    medicao = {"classe": "celular", "webgl": "2", "nivel": "detalhado", "sistemas": 13, "ms_primeiro_quadro": 966,
               "mb_baixados": 30, "triangulos_mil": 897, "acabamento": "fisico", "qps": 41, "perdas": 1,
               "corpo": "f"}
    eventos = [
        {"acao": "atlas_sistema_alternar", "entidade": "rota", "entidade_id": "/area/atlas",
         "detalhes": {"sistema": "musculos", "estado": "ligado", "corpo": "m"}},
        {"acao": "atlas_corpo_trocar", "entidade": "rota", "entidade_id": "/area/atlas", "detalhes": {"corpo": "f"}},
        {"acao": "atlas_medicao", "entidade": "rota", "entidade_id": "/area/atlas", "detalhes": medicao},
    ]
    r = c.post("/api/v1/uso", json={"eventos": eventos}, headers=_cabecalhos(csrf))
    assert r.status_code == 202 and r.json() == {"gravados": 3, "descartados": 0}
    gravada = next(linha for linha in ctx["gravados"] if linha["acao"] == "atlas_medicao")
    assert json.loads(gravada["detalhes"]) == medicao and gravada["entidade_id"] == "/area/atlas"
    troca = next(linha for linha in ctx["gravados"] if linha["acao"] == "atlas_corpo_trocar")
    assert json.loads(troca["detalhes"]) == {"corpo": "f"} and troca["entidade_id"] == "/area/atlas"
    # Chave a mais do que a maior ação declara: 400 sem gravar nada, como antes.
    excesso = {**medicao, "estrutura": "FMA24475"}
    r = c.post("/api/v1/uso", json={"eventos": [{"acao": "atlas_medicao", "entidade": "rota", "detalhes": excesso}]},
               headers=_cabecalhos(csrf))
    assert r.status_code == 400 and r.json()["erro"] == "entrada_invalida" and "FMA24475" not in r.text
    assert len(ctx["gravados"]) == 3


def test_uso_valida_corpo_sem_ecoar_valores(ctx):
    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    r = c.post("/api/v1/uso", json={"eventos": [{"acao": "x" * 99, "entidade": "rota", "extra": "123.456.789-01"}]},
               headers=_cabecalhos(csrf))
    assert r.status_code == 400 and r.json()["erro"] == "entrada_invalida"
    assert "123.456.789-01" not in r.text and {d["campo"] for d in r.json()["detalhes"]} >= {"eventos.0.acao"}


def test_uso_limite_por_associado(ctx):
    c = ctx["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    corpo = {"eventos": [{"acao": "pagina_ver", "entidade": "rota"}]}
    estados = [c.post("/api/v1/uso", json=corpo, headers=_cabecalhos(csrf)).status_code for _ in range(4)]
    assert estados == [202, 202, 202, 429]


# ----------------------------------------------------------------------- SPA
def test_spa_servida_em_qualquer_rota_da_area_sem_cache(ctx):
    c = ctx["c"]
    entrar(c)
    for caminho in ("/area", "/area/beneficios", "/area/qualquer/coisa"):
        r = c.get(caminho)
        assert r.status_code == 200 and 'id="raiz"' in r.text and r.headers["cache-control"] == "no-store", caminho


def test_spa_ausente_responde_503(ctx, tmp_path, monkeypatch):
    c = ctx["c"]
    entrar(c)
    monkeypatch.setattr(ctx["spa"], "INDEX", tmp_path / "nao-existe.html")
    monkeypatch.setattr(ctx["spa"], "_cache", None)
    r = c.get("/area")
    assert r.status_code == 503 and r.headers["X-Request-Id"] in r.text


def test_raiz_vai_para_o_login_ou_para_a_area(ctx):
    """Sem sessão, direto ao Login APM (formulário ou SSO); a página de entrada fica sem rota."""
    c = ctx["c"]
    r = c.get("/", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/auth/login?next=/area"
    assert r.headers["cache-control"] == "no-store"
    entrar(c)
    r = c.get("/", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/area"


def test_entrada_serve_css_e_fontes_locais(ctx):
    c = ctx["c"]
    css = c.get("/static/entrada.css")
    assert css.status_code == 200 and "fonts.googleapis" not in css.text
    assert c.get("/static/fonts/sora-latin-400-normal.woff2").status_code == 200


def test_sessao_informa_dados_de_demonstracao(ctx, monkeypatch):
    from app.config import get_settings

    c = ctx["c"]
    entrar(c)
    assert c.get("/api/v1/sessao").json()["dados_demonstracao"] is True  # hub stub nos testes
    monkeypatch.setattr(get_settings(), "hub_mode", "real")
    monkeypatch.setattr(get_settings(), "smtp_mode", "real")
    assert c.get("/api/v1/sessao").json()["dados_demonstracao"] is False


def test_csp_sem_inline_e_com_hosts_de_imagem(ctx):
    csp = ctx["c"].get("/auth/login").headers["content-security-policy"]
    assert "unsafe-inline" not in csp and "unsafe-eval" not in csp
    assert "style-src 'self';" in csp and "img-src 'self' data: https://www.apm.org.br;" in csp
    assert "frame-ancestors 'none'" in csp and "form-action 'self' https://login.apm.org.br" in csp


def test_asset_404_nao_fica_imutavel(ctx):
    r = ctx["c"].get("/static/spa/assets/inexistente-abc123.js")
    assert r.status_code == 404 and r.headers["cache-control"] == "no-store"


# -------------------------------------------------------------------- logout
def test_logout_limpa_cookie_e_volta_para_o_inicio(ctx):
    c = ctx["c"]
    csrf_form = None
    entrar(c)
    csrf_form = c.get("/api/v1/sessao").json()["csrf"]
    r = c.post("/auth/logout", data={"csrf": csrf_form}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/"
    assert c.get("/api/v1/sessao").status_code == 401
    # Depois do Sair, a volta para `/` segue para o Login APM.
    r = c.get("/", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/auth/login?next=/area"


def test_verificacao_publica_no_visual_novo_sem_dado_extra(ctx, monkeypatch):
    """Três estados da página pública; só nome e situação, sem inline e sem script (ADR-0013/0014)."""
    from datetime import datetime

    from sqlalchemy.exc import OperationalError

    from app.dominio import carteirinha

    c = ctx["c"]
    achado = carteirinha.Verificacao(nome="TELMA NOGUEIRA", situacao="Ativo",
                                     contact_id="6b1f3c1e-4f3a-5d2b-9c7e-a5e0c0de57b0",
                                     verificado_em=datetime(2026, 10, 20, 18, 55), resultado="ativo")
    monkeypatch.setattr(carteirinha, "resolver", lambda token: achado)
    r = c.get("/verificar/AAAAAAAAAAAAAAAAAAAA")
    assert r.status_code == 200 and r.headers["x-robots-tag"] == "noindex, nofollow"
    html = r.text
    assert '<h1 class="verificacao__nome" id="verificacao-nome">TELMA NOGUEIRA</h1>' in html
    assert "verificacao__situacao--ativo" in html and "20/10/2026 às 15:55" in html
    assert "/static/entrada.css?v=" in html
    for proibido in (" style=", "<script", "<form", "CRM", "6b1f3c1e"):
        assert proibido not in html.split("<main", 1)[-1], proibido

    monkeypatch.setattr(carteirinha, "resolver", lambda token: None)
    r = c.get("/verificar/AAAAAAAAAAAAAAAAAAAA")
    assert r.status_code == 404 and "Carteirinha não encontrada" in r.text

    def fora(token):
        raise OperationalError("select", {}, Exception("down"))

    monkeypatch.setattr(carteirinha, "resolver", fora)
    r = c.get("/verificar/AAAAAAAAAAAAAAAAAAAA")
    assert r.status_code == 503 and "Verificação indisponível" in r.text


# ------------------------------------------------- edição do cadastro (hub)
class _HubEspiao:
    def __init__(self):
        self.chamadas = []

    def __getattr__(self, nome):
        return lambda *a, **kw: self.chamadas.append(nome)


@pytest.fixture
def edicao(ctx, monkeypatch):
    from app.api.v1 import perfil as rota_perfil
    from app.integracoes import email as correio
    from app.integracoes.hub import redefinir_hub
    from app.limites import LimiteJanela

    hub = _HubEspiao()
    redefinir_hub(hub)
    limites = []
    monkeypatch.setattr(LimiteJanela, "permitir", lambda self, chave: limites.append(chave) or True)
    enviados = []
    monkeypatch.setattr(correio, "enviar", lambda *a, **kw: enviados.append(a))
    monkeypatch.setattr(rota_perfil.email_verificacao, "iniciar",
                        lambda *a: pytest.fail("código gerado com a edição desligada"))
    yield {**ctx, "hub": hub, "limites": limites, "enviados": enviados}
    redefinir_hub(None)


_ESCRITAS = [
    ("put", "/api/v1/perfil/contato", {"json": {"celular": "11977776666"}}),
    ("post", "/api/v1/perfil/email", {"json": {"email": "nova@exemplo.org"}}),
    ("post", "/api/v1/perfil/email/confirmar", {"json": {"email": "nova@exemplo.org", "codigo": "123456"}}),
    ("post", "/api/v1/perfil/foto", {"files": {"foto": ("eu.jpg", b"\xff\xd8\xff" + b"0" * 64, "image/jpeg")}}),
    ("delete", "/api/v1/perfil/foto", {"headers": {"Content-Type": "application/json"}}),
]


@pytest.mark.parametrize("metodo,rota,kw", _ESCRITAS)
def test_edicao_desligada_responde_recurso_desligado_sem_hub_limite_ou_email(edicao, metodo, rota, kw):
    c = edicao["c"]
    entrar(c)
    csrf = c.get("/api/v1/sessao").json()["csrf"]
    kw = {**kw, "headers": {**_cabecalhos(csrf), **kw.get("headers", {})}}
    r = getattr(c, metodo)(rota, **kw)
    assert r.status_code == 404 and r.json()["erro"] == "recurso_desligado"
    assert "Central de Relacionamento" in r.json()["mensagem"]
    assert edicao["hub"].chamadas == [] and edicao["limites"] == [] and edicao["enviados"] == []


@pytest.mark.parametrize("metodo,rota,kw", _ESCRITAS)
def test_edicao_desligada_nao_dispensa_csrf(edicao, metodo, rota, kw):
    c = edicao["c"]
    entrar(c)
    r = getattr(c, metodo)(rota, **kw, **({} if "headers" in kw else {"headers": {"X-CSRF-Token": "errado"}}))
    assert r.status_code == 403 and r.json()["erro"] == "csrf_invalido"


def test_perfil_informa_edicao_disponivel(ctx, monkeypatch):
    from app.api.v1 import perfil as rota_perfil
    from app.config import get_settings
    from app.dominio import perfil as dominio

    monkeypatch.setattr(rota_perfil.perfil, "obter", lambda cid: dominio.Perfil(contact_id=cid, nome="Telma"))
    monkeypatch.setattr(dominio, "_endereco_disponivel", True)
    c = ctx["c"]
    entrar(c)
    corpo = c.get("/api/v1/perfil").json()
    assert corpo["edicao_disponivel"] is False and corpo["endereco_disponivel"] is False
    monkeypatch.setattr(get_settings(), "hub_escrita_habilitada", True)
    corpo = c.get("/api/v1/perfil").json()
    assert corpo["edicao_disponivel"] is True and corpo["endereco_disponivel"] is True
