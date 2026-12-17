#!/usr/bin/env python3
"""Captura datada do texto descritivo do atlas (ADR-0029): Wikidata e Wikipédia.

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

Sem dependência fora da biblioteca padrão. Só fala com três hosts fixos e não segue redirect.
Uso: python3 -I capturar_wikipedia.py
"""

from __future__ import annotations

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
TETO_TITULO = 255

SPARQL = "https://query.wikidata.org/sparql"
API = {"pt": "https://pt.wikipedia.org/w/api.php", "en": "https://en.wikipedia.org/w/api.php"}
SITE = {"https://pt.wikipedia.org/": "pt", "https://en.wikipedia.org/": "en"}
HOSTS = frozenset({"query.wikidata.org", "pt.wikipedia.org", "en.wikipedia.org"})

ID_CONCEITO = re.compile(r"^FMA\d{1,7}$")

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
            # O servidor diz quanto esperar (em segundos); sem o cabeçalho vale o recuo crescente.
            pedido_espera = (erro.headers.get("Retry-After") or "").strip() if erro.headers else ""
            espera = float(min(int(pedido_espera), ESPERA_MAXIMA)) if pedido_espera.isdigit() else 0.0
        except (urllib.error.URLError, TimeoutError, ConnectionError) as erro:
            ultima = erro
            espera = 0.0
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


def main() -> int:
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


if __name__ == "__main__":
    sys.exit(main())
