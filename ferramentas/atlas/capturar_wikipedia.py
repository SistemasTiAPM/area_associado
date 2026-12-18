#!/usr/bin/env python3
"""Captura datada do texto descritivo do atlas (ADR-0029, ADR-0031): Wikidata e Wikipédia.

Roda UMA vez por decisão de recaptura, nunca no build nem no deploy. O que grava em `fontes/`
passa a ser a única coisa que o `preparar.py` lê: a página do atlas e o pipeline de todo dia
não falam com a Wikipédia nem com o Wikidata.

O que faz, em ordem:
  1. Lê os conceitos FMA do BodyParts3D (árvores IS-A e PART-OF) já capturados em `fontes/`.
  2. Wikidata (CC0): artigos da Wikipédia em português e em inglês ligados a esses conceitos
     (`wikidata/artigos.csv`) e apelidos em português (`wikidata/apelidos_pt.csv`).
  3. Wikipédia (CC BY-SA 4.0): introdução em texto puro de cada artigo em português e, para
     conceito sem artigo em português, do artigo em inglês, com `pageid`, `revid` e data da
     revisão (`wikipedia/pt.json`, `wikipedia/en.json`). Desambiguação e página ausente ficam fora.
  4. Refaz em `SHA256SUMS` as linhas dos arquivos que gravou.

Corpo feminino (`--corpo f`, ADR-0031): a mesma captura para os identificadores do conjunto do
HuBMAP, que são da FMA (P1402) ou da UBERON (P1554). Grava arquivos próprios, com o sufixo `-fem`,
e não toca os do corpo masculino: `wikidata/rotulos-fem.csv` (item, FMA e TA2 do mesmo item,
rótulos), `wikidata/artigos-fem.csv`, `wikidata/apelidos_pt-fem.csv`, `wikipedia/pt-fem.json` e
`wikipedia/en-fem.json`. Entram também os conceitos FMA que a terminologia já capturada dá como
equivalentes (o conceito sem lado de "Left ovary" é "ovary"): é deles que vem o texto da peça.
Nenhuma fonte de terminologia é recapturada aqui.

Sem dependência fora da biblioteca padrão. Só fala com três hosts fixos e não segue redirect.
Uso: python3 -I capturar_wikipedia.py [--corpo m|f]
"""

from __future__ import annotations

import argparse
import csv
import datetime
import hashlib
import io
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
FONTES = RAIZ / "fontes"

AGENTE = "atlas-pipeline/1.0 (captura offline de dados abertos)"
TEMPO_REDE = 90
TETO_RESPOSTA = 64 * 1024 * 1024
TENTATIVAS = 6
PAUSA = 1.0
ESPERA_MAXIMA = 120
LOTE = 20  # limite da API para introduções (`exlimit`) por pedido
# O serviço de consulta do Wikidata limita pedidos seguidos do mesmo cliente (em 18/12/2026,
# um por minuto) e devolve 502 para consulta com lista longa demais: a captura do corpo feminino
# consulta em lotes de identificadores e espera entre um pedido e outro.
PAUSA_CONSULTA = 65.0
LOTE_CONSULTA = 250
TETO_TITULO = 255

SPARQL = "https://query.wikidata.org/sparql"
API = {"pt": "https://pt.wikipedia.org/w/api.php", "en": "https://en.wikipedia.org/w/api.php"}
SITE = {"https://pt.wikipedia.org/": "pt", "https://en.wikipedia.org/": "en"}
HOSTS = frozenset({"query.wikidata.org", "pt.wikipedia.org", "en.wikipedia.org"})

ID_CONCEITO = re.compile(r"^FMA\d{1,7}$")
ID_NO = re.compile(r"^(?:FMA\d{1,7}|UBERON\d{7})$")

# Corpo feminino: os identificadores entram na consulta como lista fechada (`VALUES`), FMA e UBERON
# em ramos separados, e voltam já com o prefixo. O que a consulta busca do item vai DENTRO de cada
# ramo: fora da união, o serviço resolve primeiro o padrão solto (todos os artigos de todas as
# Wikipédias) e só depois junta com os itens, e estoura o tempo (HTTP 500 em 18/12/2026).
def ramos_fem(dentro: str = "") -> str:
    return (
        "  {\n    VALUES ?n { %(fma)s }\n    ?item wdt:P1402 ?n .\n"
        + dentro
        + '    BIND(CONCAT("FMA", ?n) AS ?id)\n  } UNION {\n'
        + "    VALUES ?n { %(uberon)s }\n    ?item wdt:P1554 ?n .\n"
        + dentro
        + '    BIND(CONCAT("UBERON", ?n) AS ?id)\n  }\n'
    )


CONSULTA_ROTULOS_FEM = (
    "SELECT ?id ?item ?fma ?ta2 ?en ?pt ?ptbr WHERE {\n"
    + ramos_fem()
    + """  OPTIONAL { ?item wdt:P1402 ?fma }
  OPTIONAL { ?item wdt:P7173 ?ta2 }
  OPTIONAL { ?item rdfs:label ?en FILTER(LANG(?en)="en") }
  OPTIONAL { ?item rdfs:label ?pt FILTER(LANG(?pt)="pt") }
  OPTIONAL { ?item rdfs:label ?ptbr FILTER(LANG(?ptbr)="pt-br") }
}
"""
)

# O site entra como FILTER, não como VALUES, para o serviço partir dos itens e não dos sites.
CONSULTA_ARTIGOS_FEM = (
    "SELECT ?id ?site ?titulo WHERE {\n"
    + ramos_fem(
        "    ?artigo schema:about ?item ; schema:isPartOf ?site ; schema:name ?titulo .\n"
        "    FILTER(?site IN (<https://pt.wikipedia.org/>, <https://en.wikipedia.org/>))\n"
    )
    + "}\n"
)

CONSULTA_APELIDOS_FEM = (
    "SELECT ?id ?apelido WHERE {\n"
    + ramos_fem(
        "    ?item skos:altLabel ?apelido .\n"
        '    FILTER(LANG(?apelido) IN ("pt", "pt-br"))\n'
    )
    + "}\n"
)

CONSULTA_ARTIGOS = """SELECT ?fma ?site ?titulo WHERE {
  VALUES ?site { <https://pt.wikipedia.org/> <https://en.wikipedia.org/> }
  ?item wdt:P1402 ?fma .
  ?artigo schema:about ?item ; schema:isPartOf ?site ; schema:name ?titulo .
}
"""

CONSULTA_APELIDOS = """SELECT ?fma ?apelido WHERE {
  ?item wdt:P1402 ?fma ; skos:altLabel ?apelido .
  FILTER(LANG(?apelido) IN ("pt", "pt-br"))
}
"""


class ErroCaptura(Exception):
    """Falha que interrompe a captura com mensagem para o operador."""


class _SemRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102, ANN001
        raise ErroCaptura(f"Redirect recusado ({code}) de {req.full_url} para {newurl}.")


_ABRIDOR = urllib.request.build_opener(_SemRedirect())


def pedir(url: str, parametros: dict[str, str], aceita: str) -> bytes:
    """POST com corpo de formulário, host conferido, sem redirect, com teto e novas tentativas."""
    partes = urllib.parse.urlsplit(url)
    if partes.scheme != "https" or partes.hostname not in HOSTS:
        raise ErroCaptura(f"Host fora da lista: {url}")
    corpo = urllib.parse.urlencode(parametros).encode("utf-8")
    cabecalhos = {
        "User-Agent": AGENTE,
        "Accept": aceita,
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
    }
    ultima: Exception | None = None
    espera = 0.0
    for tentativa in range(TENTATIVAS):
        if tentativa:
            time.sleep(max(espera, 10.0 * tentativa))
        pedido = urllib.request.Request(url, data=corpo, headers=cabecalhos, method="POST")
        try:
            with _ABRIDOR.open(pedido, timeout=TEMPO_REDE) as resposta:
                dados = resposta.read(TETO_RESPOSTA + 1)
            if len(dados) > TETO_RESPOSTA:
                raise ErroCaptura(f"Resposta maior que o teto em {url}.")
            return dados
        except urllib.error.HTTPError as erro:
            if erro.code not in (429, 500, 502, 503, 504):
                raise ErroCaptura(f"{url}: HTTP {erro.code}.") from erro
            ultima = erro
            print(f"  {partes.hostname}: HTTP {erro.code}, tentativa {tentativa + 1}/{TENTATIVAS}", flush=True)
            # O servidor diz quanto esperar (em segundos); sem o cabeçalho vale o recuo crescente.
            pedido_espera = (erro.headers.get("Retry-After") or "").strip() if erro.headers else ""
            espera = float(min(int(pedido_espera), ESPERA_MAXIMA)) if pedido_espera.isdigit() else 0.0
        except (urllib.error.URLError, TimeoutError, ConnectionError) as erro:
            ultima = erro
            espera = 0.0
            print(f"  {partes.hostname}: {type(erro).__name__}, tentativa {tentativa + 1}/{TENTATIVAS}", flush=True)
    raise ErroCaptura(f"{url}: sem resposta depois de {TENTATIVAS} tentativas ({ultima}).")


# --------------------------------------------------------------------------- conceitos


def conceitos_do_modelo() -> set[str]:
    """Todo conceito FMA que aparece nas tabelas do BodyParts3D (estruturas e ancestrais)."""
    base = FONTES / "bodyparts3d"
    achados: set[str] = set()
    for nome, colunas in (
        ("isa_parts_list_e.txt", ("concept id",)),
        ("partof_parts_list_e.txt", ("concept id",)),
        ("isa_inclusion_relation_list.txt", ("parent id", "child id")),
        ("partof_inclusion_relation_list.txt", ("parent id", "child id")),
        ("isa_element_parts.txt", ("concept id",)),
        ("partof_element_parts.txt", ("concept id",)),
    ):
        with (base / nome).open(encoding="utf-8", newline="") as arquivo:
            for linha in csv.DictReader(arquivo, delimiter="\t"):
                for coluna in colunas:
                    valor = (linha.get(coluna) or "").strip()
                    if ID_CONCEITO.fullmatch(valor):
                        achados.add(valor)
    if not achados:
        raise ErroCaptura("Nenhum conceito FMA nas tabelas do BodyParts3D.")
    return achados


# --------------------------------------------------------------------------- Wikidata


def consultar(consulta: str, colunas: tuple[str, ...]) -> list[dict[str, str]]:
    bruto = pedir(SPARQL, {"query": consulta}, "text/csv")
    try:
        texto = bruto.decode("utf-8")
    except UnicodeDecodeError as erro:
        raise ErroCaptura("Wikidata devolveu texto que não é UTF-8.") from erro
    leitor = csv.DictReader(io.StringIO(texto, newline=""))
    if leitor.fieldnames is None or list(leitor.fieldnames) != list(colunas):
        raise ErroCaptura(f"Wikidata: colunas esperadas {colunas}, obtidas {leitor.fieldnames}.")
    return list(leitor)


def numero(conceito: str) -> int:
    return int(conceito[3:])


def capturar_artigos(conceitos: set[str]) -> list[tuple[str, str, str]]:
    """(conceito, idioma, título) dos artigos ligados; um artigo por conceito e idioma."""
    escolhido: dict[tuple[str, str], str] = {}
    for linha in consultar(CONSULTA_ARTIGOS, ("fma", "site", "titulo")):
        fma, idioma, titulo = linha["fma"].strip(), SITE.get(linha["site"].strip()), linha["titulo"].strip()
        if not fma.isdigit() or idioma is None or not titulo or len(titulo) > TETO_TITULO:
            continue
        conceito = "FMA" + fma
        if conceito not in conceitos:
            continue
        chave = (conceito, idioma)
        # Mais de um item do Wikidata com o mesmo FMA: fica o título de menor ordem (estável).
        if chave not in escolhido or titulo < escolhido[chave]:
            escolhido[chave] = titulo
    return sorted(((c, i, t) for (c, i), t in escolhido.items()), key=lambda r: (numero(r[0]), r[1]))


def capturar_apelidos(conceitos: set[str]) -> list[tuple[str, str]]:
    achados: set[tuple[str, str]] = set()
    for linha in consultar(CONSULTA_APELIDOS, ("fma", "apelido")):
        fma, apelido = linha["fma"].strip(), " ".join(linha["apelido"].split())
        if fma.isdigit() and apelido and len(apelido) <= 120 and "FMA" + fma in conceitos:
            achados.add(("FMA" + fma, apelido))
    return sorted(achados, key=lambda r: (numero(r[0]), r[1]))


# --------------------------------------------------------------------------- Wikipédia


def introducoes(idioma: str, titulos: list[str]) -> list[dict[str, object]]:
    """Introdução, `pageid`, `revid` e data de cada título; pula ausente e desambiguação."""
    artigos: dict[str, dict[str, object]] = {}
    for inicio in range(0, len(titulos), LOTE):
        lote = titulos[inicio : inicio + LOTE]
        paginas: dict[int, dict] = {}
        destino = {t: t for t in lote}
        continuar: dict[str, str] = {}
        for _ in range(LOTE + 2):
            parametros = {
                "action": "query",
                "format": "json",
                "formatversion": "2",
                "prop": "extracts|revisions|pageprops",
                "exintro": "1",
                "explaintext": "1",
                "exsectionformat": "plain",
                "exlimit": str(LOTE),
                "rvprop": "ids|timestamp",
                "ppprop": "disambiguation",
                "redirects": "1",
                "maxlag": "5",
                "titles": "|".join(lote),
                **continuar,
            }
            try:
                resposta = json.loads(pedir(API[idioma], parametros, "application/json"))
            except json.JSONDecodeError as erro:
                raise ErroCaptura(f"Wikipédia ({idioma}) devolveu JSON inválido.") from erro
            if "error" in resposta:
                raise ErroCaptura(f"Wikipédia ({idioma}): {resposta['error'].get('code')}.")
            consulta = resposta.get("query", {})
            for troca in (*consulta.get("normalized", []), *consulta.get("redirects", [])):
                for pedido_titulo, final in list(destino.items()):
                    if final == troca.get("from"):
                        destino[pedido_titulo] = troca.get("to", final)
            for pagina in consulta.get("pages", []):
                if isinstance(pagina.get("pageid"), int):
                    paginas.setdefault(pagina["pageid"], {}).update(pagina)
            continuar = {k: str(v) for k, v in resposta.get("continue", {}).items()}
            if not continuar:
                break
            time.sleep(PAUSA)
        else:
            raise ErroCaptura(f"Wikipédia ({idioma}): continuação sem fim no lote {inicio}.")
        por_titulo = {str(p.get("title")): p for p in paginas.values()}
        for pedido_titulo in lote:
            pagina = por_titulo.get(destino[pedido_titulo])
            if pagina is None or pagina.get("missing") or "disambiguation" in pagina.get("pageprops", {}):
                continue
            revisoes = pagina.get("revisions") or []
            texto = pagina.get("extract")
            if not revisoes or not isinstance(texto, str) or not texto.strip():
                continue
            revisao = revisoes[0]
            if not isinstance(revisao.get("revid"), int) or not isinstance(revisao.get("timestamp"), str):
                continue
            artigos[pedido_titulo] = {
                "titulo": pedido_titulo,
                "pagina": str(pagina["title"]),
                "pageid": pagina["pageid"],
                "revid": revisao["revid"],
                "data": revisao["timestamp"],
                "texto": texto.replace("\r\n", "\n").strip(),
            }
        print(f"  {idioma}: {min(inicio + LOTE, len(titulos))}/{len(titulos)}", flush=True)
        time.sleep(PAUSA)
    return [artigos[t] for t in sorted(artigos)]


# --------------------------------------------------------------------------- saída


def gravar_csv(caminho: Path, cabecalho: tuple[str, ...], linhas: list[tuple[str, ...]]) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    with caminho.open("w", encoding="utf-8", newline="") as arquivo:
        escritor = csv.writer(arquivo, lineterminator="\n")
        escritor.writerow(cabecalho)
        escritor.writerows(linhas)


def gravar_json(caminho: Path, dados: object) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    caminho.write_text(json.dumps(dados, ensure_ascii=False, sort_keys=True, indent=1) + "\n", encoding="utf-8")


def atualizar_resumos(relativos: list[str]) -> None:
    """Troca (ou acrescenta) em SHA256SUMS as linhas dos arquivos gravados; mantém as demais."""
    lista = FONTES / "SHA256SUMS"
    atuais: dict[str, str] = {}
    for linha in lista.read_text(encoding="utf-8").splitlines():
        partes = linha.split(maxsplit=1)
        if len(partes) == 2:
            atuais[partes[1].strip().lstrip("*")] = partes[0]
    for relativo in relativos:
        atuais[relativo] = hashlib.sha256((FONTES / relativo).read_bytes()).hexdigest()
    lista.write_text("".join(f"{atuais[r]}  {r}\n" for r in sorted(atuais)), encoding="utf-8")


# --------------------------------------------------------------------------- corpo feminino


def ordem_id(identificador: str) -> tuple[int, int]:
    return (0, int(identificador[3:])) if identificador.startswith("FMA") else (1, int(identificador[6:]))


def consulta_fem(modelo: str, ids: list[str]) -> str:
    """Consulta com a lista fechada de identificadores (só dígitos entram no texto da consulta)."""
    if any(not ID_NO.fullmatch(i) for i in ids):
        raise ErroCaptura("Identificador fora do padrão na lista do corpo feminino.")
    return modelo % {
        "fma": " ".join(f'"{i[3:]}"' for i in ids if i.startswith("FMA")),
        "uberon": " ".join(f'"{i[6:]}"' for i in ids if i.startswith("UBERON")),
    }


_ultima_consulta = 0.0


def consultar_fem(modelo: str, ids: set[str], colunas: tuple[str, ...]) -> tuple[list[dict[str, str]], str]:
    """Roda a consulta em lotes, com a espera entre pedidos; devolve as linhas e a consulta inteira.

    A consulta devolvida (a que fica versionada ao lado do resultado) é a equivalente, com a lista
    completa de identificadores; o serviço recebeu a mesma consulta, um lote da lista por vez.
    """
    global _ultima_consulta  # noqa: PLW0603
    ordenados = sorted(ids, key=ordem_id)
    linhas: list[dict[str, str]] = []
    for inicio in range(0, len(ordenados), LOTE_CONSULTA):
        espera = _ultima_consulta + PAUSA_CONSULTA - time.monotonic()
        if _ultima_consulta and espera > 0:
            time.sleep(espera)
        try:
            linhas.extend(consultar(consulta_fem(modelo, ordenados[inicio : inicio + LOTE_CONSULTA]), colunas))
        finally:
            _ultima_consulta = time.monotonic()
        print(f"  wikidata ({colunas[-1]}): {min(inicio + LOTE_CONSULTA, len(ordenados))}/{len(ordenados)}", flush=True)
    return linhas, consulta_fem(modelo, ordenados)


def preparar_do_pipeline():  # noqa: ANN201
    """Módulo `preparar` deste diretório: é dele a leitura do crosswalk e da terminologia capturada.

    O modo isolado (`-I`) tira o diretório do script do caminho de importação; ele entra aqui de
    propósito, e só ele: é código versionado, não dado baixado.
    """
    if str(RAIZ) not in sys.path:
        sys.path.insert(0, str(RAIZ))
    import preparar  # noqa: PLC0415

    return preparar


def capturar_feminino() -> int:
    preparar = preparar_do_pipeline()
    try:
        preparar.conferir_fontes()
        descricao = json.loads((FONTES / "malhas-fem.json").read_text(encoding="utf-8"))
        arvore = preparar.ler_arvore_hra(descricao, None)
        crosswalk, _ = preparar.ler_crosswalk(set(arvore.nomes))
        correcoes = preparar.ler_correcoes_hra(crosswalk, set(arvore.nomes))
        terminologia = preparar.Terminologia()
    except preparar.ErroPipeline as erro:
        raise ErroCaptura(str(erro)) from erro
    rotulo_de: dict[str, str] = {}
    for identificador, rotulo in [*crosswalk.values(), *(par for par in correcoes.values() if par)]:
        rotulo_de.setdefault(identificador, rotulo)
    proprios = set(rotulo_de)
    print(f"identificadores do corpo feminino: {len(proprios)}", flush=True)

    linhas_rotulos: set[tuple[str, ...]] = set()
    linhas, consulta_rotulos = consultar_fem(CONSULTA_ROTULOS_FEM, proprios, ("id", "item", "fma", "ta2", "en", "pt", "ptbr"))
    fmas_do_item: dict[str, set[str]] = {}
    ta2_do_item: dict[str, set[str]] = {}
    for linha in linhas:
        identificador = linha["id"].strip()
        if identificador not in proprios:
            continue
        campos = tuple(" ".join((linha[c] or "").split()) for c in ("item", "fma", "ta2", "en", "pt", "ptbr"))
        if not campos[0].startswith("http://www.wikidata.org/entity/Q") or any(len(c) > 400 for c in campos):
            continue
        linhas_rotulos.add((identificador, *campos))
        if campos[1].isdigit():
            fmas_do_item.setdefault(identificador, set()).add("FMA" + campos[1])
        if campos[2]:
            ta2_do_item.setdefault(identificador, set()).add(campos[2])
    print(f"rótulos: {len(linhas_rotulos)} linhas para {len({l[0] for l in linhas_rotulos})} identificadores", flush=True)

    # Conceitos equivalentes pela terminologia já capturada (FMA do mesmo item e FMA do mesmo termo TA2).
    extras: set[str] = set()
    for identificador in proprios:
        do_item = {f for f in fmas_do_item.get(identificador, ()) if ID_CONCEITO.fullmatch(f)}
        ta2s = set(ta2_do_item.get(identificador, ()))
        for conceito in (identificador, *sorted(do_item)):
            achado = terminologia.achar(conceito, rotulo_de[identificador])
            if achado:
                ta2s.add(achado[1])
        extras |= do_item
        for ta2 in ta2s:
            extras |= {f for f in terminologia.por_ta2.get(ta2, ()) if ID_CONCEITO.fullmatch(f)}
    todos = proprios | extras
    print(f"conceitos equivalentes pela terminologia: {len(extras - proprios)}", flush=True)

    linhas, consulta_artigos = consultar_fem(CONSULTA_ARTIGOS_FEM, todos, ("id", "site", "titulo"))
    escolhido: dict[tuple[str, str], str] = {}
    for linha in linhas:
        identificador, idioma, titulo = linha["id"].strip(), SITE.get(linha["site"].strip()), linha["titulo"].strip()
        if identificador not in todos or idioma is None or not titulo or len(titulo) > TETO_TITULO:
            continue
        chave = (identificador, idioma)
        # Mais de um item do Wikidata com o mesmo identificador: fica o título de menor ordem (estável).
        if chave not in escolhido or titulo < escolhido[chave]:
            escolhido[chave] = titulo
    artigos = sorted(((c, i, t) for (c, i), t in escolhido.items()), key=lambda r: (ordem_id(r[0]), r[1]))

    linhas, consulta_apelidos = consultar_fem(CONSULTA_APELIDOS_FEM, todos, ("id", "apelido"))
    achados: set[tuple[str, str]] = set()
    for linha in linhas:
        identificador, apelido = linha["id"].strip(), " ".join(linha["apelido"].split())
        if identificador in todos and apelido and len(apelido) <= 120:
            achados.add((identificador, apelido))
    apelidos = sorted(achados, key=lambda r: (ordem_id(r[0]), r[1]))

    com_pt = {c for c, idioma, _ in artigos if idioma == "pt"}
    titulos_pt = sorted({t for _, idioma, t in artigos if idioma == "pt"})
    titulos_en = sorted({t for c, idioma, t in artigos if idioma == "en" and c not in com_pt})
    print(f"artigos ligados: {len(artigos)} | pt: {len(titulos_pt)} | en sem pt: {len(titulos_en)}")
    print(f"apelidos em português: {len(apelidos)}")

    hoje = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    for idioma, titulos in (("pt", titulos_pt), ("en", titulos_en)):
        lista = introducoes(idioma, titulos)
        gravar_json(
            FONTES / "wikipedia" / f"{idioma}-fem.json",
            {
                "capturado_em": hoje,
                "api": API[idioma],
                "licenca": "CC BY-SA 4.0",
                "url_licenca": "https://creativecommons.org/licenses/by-sa/4.0/",
                "artigos": lista,
            },
        )
        print(f"introduções {idioma}: {len(lista)} de {len(titulos)} títulos")

    base = FONTES / "wikidata"
    gravar_csv(base / "rotulos-fem.csv", ("id", "item", "fma", "ta2", "en", "pt", "ptbr"),
               sorted(linhas_rotulos, key=lambda r: (ordem_id(r[0]), r[1:])))
    gravar_csv(base / "artigos-fem.csv", ("id", "idioma", "titulo"), artigos)
    gravar_csv(base / "apelidos_pt-fem.csv", ("id", "apelido"), apelidos)
    (base / "rotulos-fem.rq").write_text(consulta_rotulos, encoding="utf-8")
    (base / "artigos-fem.rq").write_text(consulta_artigos, encoding="utf-8")
    (base / "apelidos_pt-fem.rq").write_text(consulta_apelidos, encoding="utf-8")
    atualizar_resumos(
        [
            "wikidata/rotulos-fem.csv",
            "wikidata/rotulos-fem.rq",
            "wikidata/artigos-fem.csv",
            "wikidata/artigos-fem.rq",
            "wikidata/apelidos_pt-fem.csv",
            "wikidata/apelidos_pt-fem.rq",
            "wikipedia/pt-fem.json",
            "wikipedia/en-fem.json",
        ]
    )
    print(f"captura do corpo feminino de {hoje} gravada em {FONTES}")
    return 0


def capturar_masculino() -> int:
    try:
        conceitos = conceitos_do_modelo()
        print(f"conceitos do modelo: {len(conceitos)}")

        artigos = capturar_artigos(conceitos)
        apelidos = capturar_apelidos(conceitos)
        com_pt = {c for c, idioma, _ in artigos if idioma == "pt"}
        titulos_pt = sorted({t for _, idioma, t in artigos if idioma == "pt"})
        # Inglês só para conceito sem artigo em português (é o que vai para tradução).
        titulos_en = sorted({t for c, idioma, t in artigos if idioma == "en" and c not in com_pt})
        print(f"artigos ligados: {len(artigos)} | pt: {len(titulos_pt)} | en sem pt: {len(titulos_en)}")
        print(f"apelidos em português: {len(apelidos)}")

        hoje = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        capturas = {}
        for idioma, titulos in (("pt", titulos_pt), ("en", titulos_en)):
            lista = introducoes(idioma, titulos)
            capturas[idioma] = lista
            gravar_json(
                FONTES / "wikipedia" / f"{idioma}.json",
                {
                    "capturado_em": hoje,
                    "api": API[idioma],
                    "licenca": "CC BY-SA 4.0",
                    "url_licenca": "https://creativecommons.org/licenses/by-sa/4.0/",
                    "artigos": lista,
                },
            )
            print(f"introduções {idioma}: {len(lista)} de {len(titulos)} títulos")

        gravar_csv(FONTES / "wikidata" / "artigos.csv", ("fma", "idioma", "titulo"), [(c[3:], i, t) for c, i, t in artigos])
        gravar_csv(FONTES / "wikidata" / "apelidos_pt.csv", ("fma", "apelido"), [(c[3:], a) for c, a in apelidos])
        (FONTES / "wikidata" / "artigos.rq").write_text(CONSULTA_ARTIGOS, encoding="utf-8")
        (FONTES / "wikidata" / "apelidos_pt.rq").write_text(CONSULTA_APELIDOS, encoding="utf-8")
        atualizar_resumos(
            [
                "wikidata/artigos.csv",
                "wikidata/artigos.rq",
                "wikidata/apelidos_pt.csv",
                "wikidata/apelidos_pt.rq",
                "wikipedia/pt.json",
                "wikipedia/en.json",
            ]
        )
        print(f"captura de {hoje} gravada em {FONTES}")
        return 0
    except ErroCaptura as erro:
        print(f"ERRO: {erro}", file=sys.stderr)
        return 1
    except OSError as erro:
        print(f"ERRO: {type(erro).__name__}: {erro}", file=sys.stderr)
        return 1


def main() -> int:
    analisador = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    analisador.add_argument("--corpo", choices=("m", "f"), default="m", help="corpo cuja captura será refeita (padrão: masculino)")
    argumentos = analisador.parse_args()
    if argumentos.corpo == "m":
        return capturar_masculino()
    try:
        return capturar_feminino()
    except ErroCaptura as erro:
        print(f"ERRO: {erro}", file=sys.stderr)
        return 1
    except (OSError, json.JSONDecodeError, KeyError) as erro:
        print(f"ERRO: {type(erro).__name__}: {erro}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
