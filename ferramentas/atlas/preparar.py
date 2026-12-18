#!/usr/bin/env python3
"""Pipeline do atlas de anatomia, etapa 1 de 2 (ADR-0028, ADR-0029, ADR-0031): dados, nomes e textos.

São dois corpos, cada um com a sua fonte de malhas e os seus arquivos de saída: o masculino
(BodyParts3D, corpo inteiro) e o feminino (HuBMAP, parcial; a parte dele fica no fim deste arquivo).

Corpo masculino, em ordem:
  1. Confere o sha256 de toda fonte capturada em `fontes/` (`fontes/SHA256SUMS`).
  2. Baixa o zip de malhas do BodyParts3D 4.0 (CC BY 4.0, LSDB Archive), confere o sha256
     fixado em `fontes/malhas.json` e extrai só arquivos `FJ<n>[M].obj`.
  3. Define as estruturas: cada arquivo de elemento (FJ) vai para o conceito FMA mais
     específico que o contém na árvore IS-A.
  4. Classifica cada estrutura num sistema (`sistemas.json`).
  5. Junta os nomes: latim e português pela terminologia (TA2), usando o Wikidata como ponte
     FMA -> TA2 e, na falta, o nome em inglês. Lateralidade vira campo próprio. Apelidos em
     português (Wikidata) entram só para a busca.
  6. Monta a navegação: "parte de" (árvore PART-OF) e "tipo" (árvore IS-A) de cada estrutura,
     com a tabela dos conceitos que não têm malha própria.
  7. Junta o texto descritivo: introdução do artigo da Wikipédia em português ou, na falta,
     do artigo em inglês com a tradução versionada em `conteudo/traducoes-en-pt.json`; a
     camada da APM (`conteudo/apm.json`) prevalece sobre nome e texto de fonte aberta.
  8. Grava `indice.json`, `termos-pt.json` e `descricoes-pt.json` na saída, o plano de
     conversão em `.cache/` e os relatórios `relatorio-nomes.json` e `relatorio-textos.json`.

Corpo feminino (`executar_feminino`): as estruturas saem da árvore do GLB do HuBMAP e do
`crosswalk.csv` dele (identificador FMA ou UBERON de cada nó), com a camada de correções da APM
(`conteudo/correcoes-hra.json`); o sistema de cada peça sai da árvore (`sistemas-feminino.json`);
nomes e textos seguem a mesma regra do masculino e, onde nenhuma fonte tem o nome em português,
entra a tradução versionada em `conteudo/nomes-en-pt.json`. Grava `indice-fem.json`,
`termos-pt-fem.json`, `descricoes-pt-fem.json`, `.cache/plano-fem.json` e `relatorio-feminino.json`.

Nada aqui fala com a Wikipédia: o texto vem da captura datada em `fontes/wikipedia/`
(`capturar_wikipedia.py`). Sem dependência fora da biblioteca padrão. Roda fora da imagem.
Uso: python3 -I preparar.py [--corpo m|f|todos] [--sem-malhas] [--saida DIR] [--traducao-pendente]
                            [--gravar-arvore]
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import struct
import sys
import unicodedata
import urllib.error
import urllib.request
import zipfile
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import NamedTuple

RAIZ = Path(__file__).resolve().parent
FONTES = RAIZ / "fontes"
CACHE = RAIZ / ".cache"
SAIDA_PADRAO = RAIZ.parent.parent / "frontend" / "public" / "atlas"

AGENTE = "atlas-pipeline/0.1"
TEMPO_REDE = 60
TETO_ZIP = 400 * 1024 * 1024
TETO_OBJ = 256 * 1024 * 1024
TETO_EXTRAIDO = 6 * 1024 * 1024 * 1024
BLOCO = 1024 * 1024

NIVEIS_GRUPO = 2
NIVEIS_TIPO = 3
# Classe da IS-A com mais estruturas do que isto ("órgão", "estrutura anatômica") não ajuda a
# navegar: fica fora da trilha de "tipo". O maior sistema do atlas tem 426 estruturas.
TETO_ESTRUTURAS_DO_TIPO = 450
TAMANHO_NOME = 120
TETO_TEXTO = 900
TETO_TEXTO_APM = 2000
# Os dois tetos abaixo são os do validador da página (frontend/src/atlas/descricoes.ts): texto que
# passe deles faria a página recusar o arquivo inteiro. Mudar aqui e lá, juntos.
TETO_TEXTO_PAGINA = 2500
TETO_PARAGRAFOS = 24
MINIMO_TEXTO = 40
TETO_APELIDOS = 5
# Créditos (licença, atribuição, alterações): o que a página aceita em cada linha. Os mesmos números
# de frontend/src/atlas/indice.ts (TAMANHO_NOME) e descricoes.ts (TETO_LINHA; "alterações", o dobro).
# Linha maior faria a página recusar o arquivo inteiro: o pipeline para antes.
TETO_CREDITO_NOMES = 160
TETO_CREDITO_TEXTOS = 400
TAMANHO_APELIDO = 80
CONTEUDO = RAIZ / "conteudo"
URL_BY_SA = "https://creativecommons.org/licenses/by-sa/4.0/"

# Elementos espelhados do BodyParts3D levam o sufixo "M" (ex.: FJ1682M).
NOME_ELEMENTO = re.compile(r"^FJ\d{1,6}M?\.obj$")
NOME_ARQUIVO_FONTE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$")
ID_CONCEITO = re.compile(r"^FMA\d{1,7}$")
ID_ELEMENTO = re.compile(r"^FJ\d{1,6}M?$")
LADO = re.compile(r"\b(left|right)\b", re.IGNORECASE)
NAO_ALFANUMERICO = re.compile(r"[^a-z0-9]+")
ESPACOS = re.compile(r"\s+")
TITULO_VAZADO = re.compile(r"\n?\s*==")
# Resto de tabela da fonte no fim da linha ("... maxilar.|").
BARRA_DE_TABELA = re.compile(r"\s*\|+$")
PARENTESES_VAZIOS = re.compile(r"\(\s*[;,]?\s*\)")
ABRE_COM_PONTUACAO = re.compile(r"\(\s*[;,]\s*")
ESPACO_ANTES_DE_PONTUACAO = re.compile(r"\s+([,;.:!?])")
# Fim de frase: pontuação depois de uma palavra de 3+ caracteres (não corta em "p. ex." nem em "a.C.").
FIM_DE_FRASE = re.compile(r"(?<=[^\s.]{3}[.!?])\s+")
REVID = re.compile(r"^[1-9]\d{0,11}$")

# Corpo feminino (ADR-0031): HuBMAP Human Reference Atlas. O identificador de um nó pode ser da
# FMA ou da UBERON; no arquivo de saída os dois vão sem os dois-pontos (`FMA57991`, `UBERON0002107`).
HRA = FONTES / "hra"
PREFIXO_HRA = "https://cdn.humanatlas.io/digital-objects/ref-organ/"
TETO_GLB = 512 * 1024 * 1024
TETO_CABECALHO_GLB = 64 * 1024 * 1024
TETO_NOS_GLB = 20_000
ID_NO = re.compile(r"^(?:FMA\d{1,7}|UBERON\d{7})$")
ID_CROSSWALK = re.compile(r"^(FMA|UBERON):(\d{1,7})$")
NOME_NO_GLB = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,95}$")
MENCIONA_LADO = re.compile(r"\b(?:esquerd|direit)[oa]s?\b")
# Tem de caber no que a página aceita para o crédito das malhas (160 caracteres).
# Raiz da árvore "parte de" do corpo feminino: o mesmo conceito que é a raiz no masculino.
RAIZ_CORPO = "FMA20394"
RAIZ_CORPO_EN = "Human body"
ATRIBUICAO_HRA = (
    "Browne, K.; Schlehlein, H. 2026. 3D Reference Organ Set for Female, v1.10. HuBMAP. "
    "https://doi.org/10.48539/HBM637.DWBM.744 — CC BY 4.0"
)


class ErroPipeline(Exception):
    """Falha que interrompe o pipeline com mensagem para o operador."""


# --------------------------------------------------------------------------- integridade


def sha256_arquivo(caminho: Path) -> str:
    resumo = hashlib.sha256()
    with caminho.open("rb") as arquivo:
        while bloco := arquivo.read(BLOCO):
            resumo.update(bloco)
    return resumo.hexdigest()


def conferir_fontes() -> dict[str, str]:
    """Confere cada linha de `fontes/SHA256SUMS`; arquivo faltando ou alterado interrompe."""
    lista = FONTES / "SHA256SUMS"
    if not lista.is_file():
        raise ErroPipeline(f"{lista} não existe: capture as fontes (docs/ATLAS.md).")
    conferidos: dict[str, str] = {}
    for numero, linha in enumerate(lista.read_text(encoding="utf-8").splitlines(), start=1):
        if not linha.strip() or linha.startswith("#"):
            continue
        partes = linha.split(maxsplit=1)
        if len(partes) != 2 or not re.fullmatch(r"[0-9a-f]{64}", partes[0]):
            raise ErroPipeline(f"SHA256SUMS linha {numero}: formato inválido.")
        esperado, relativo = partes[0], partes[1].strip().lstrip("*")
        caminho = (FONTES / relativo).resolve()
        if FONTES.resolve() not in caminho.parents:
            raise ErroPipeline(f"SHA256SUMS linha {numero}: caminho fora de fontes/.")
        if not caminho.is_file():
            raise ErroPipeline(f"Fonte ausente: fontes/{relativo}")
        obtido = sha256_arquivo(caminho)
        if obtido != esperado:
            raise ErroPipeline(f"Fonte alterada: fontes/{relativo} (sha256 {obtido}).")
        conferidos[relativo] = esperado
    if not conferidos:
        raise ErroPipeline("SHA256SUMS está vazio.")
    return conferidos


# --------------------------------------------------------------------------- malhas


def baixar_fonte(descricao: dict, pasta: str, prefixo: str, teto: int, o_que: str) -> Path:
    """Baixa o arquivo de malhas (se faltar) e confere o sha256 fixado; só da origem esperada."""
    nome = str(descricao["arquivo"])
    if not NOME_ARQUIVO_FONTE.fullmatch(nome):
        raise ErroPipeline(f"Nome de arquivo inesperado para {o_que}: {nome!r}.")
    destino = CACHE / pasta / nome
    destino.parent.mkdir(parents=True, exist_ok=True)
    if destino.is_file() and sha256_arquivo(destino) == descricao["sha256"]:
        return destino
    url = descricao["url"]
    if not url.startswith(prefixo):
        raise ErroPipeline(f"URL de {o_que} fora de {prefixo}: só a distribuição CC BY 4.0 é aceita.")
    parcial = destino.with_suffix(destino.suffix + ".part")
    resumo = hashlib.sha256()
    total = 0
    pedido = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    try:
        with urllib.request.urlopen(pedido, timeout=TEMPO_REDE) as resposta, parcial.open("wb") as saida:
            while bloco := resposta.read(BLOCO):
                total += len(bloco)
                if total > teto:
                    raise ErroPipeline(f"{o_que} maior que o teto: download interrompido.")
                resumo.update(bloco)
                saida.write(bloco)
    except (urllib.error.URLError, TimeoutError, OSError) as erro:
        parcial.unlink(missing_ok=True)
        raise ErroPipeline(f"Falha ao baixar {url}: {erro}") from erro
    except ErroPipeline:
        parcial.unlink(missing_ok=True)
        raise
    if resumo.hexdigest() != descricao["sha256"]:
        parcial.unlink(missing_ok=True)
        raise ErroPipeline(
            f"sha256 de {o_que} não confere (obtido {resumo.hexdigest()}): a distribuição mudou; "
            "revise a licença antes de atualizar o descritor em fontes/."
        )
    parcial.replace(destino)
    return destino


def baixar_zip(descricao: dict) -> Path:
    """Zip de malhas do BodyParts3D (corpo masculino), só do LSDB Archive."""
    return baixar_fonte(descricao, "zips", "https://dbarchive.biosciencedbc.jp/", TETO_ZIP, "o zip do BodyParts3D")


def extrair_malhas(zip_malhas: Path, sha_zip: str) -> Path:
    """Extrai só `FJ<n>.obj`, pelo nome-base (sem confiar em caminho de dentro do zip)."""
    destino = CACHE / "obj"
    marca = destino / ".origem"
    if marca.is_file() and marca.read_text(encoding="ascii").strip() == sha_zip:
        return destino
    destino.mkdir(parents=True, exist_ok=True)
    for antigo in destino.glob("*.obj"):
        antigo.unlink()
    total = 0
    vistos: set[str] = set()
    with zipfile.ZipFile(zip_malhas) as pacote:
        for membro in pacote.infolist():
            if membro.is_dir():
                continue
            nome = Path(membro.filename).name
            if not NOME_ELEMENTO.fullmatch(nome):
                continue
            if nome in vistos:
                raise ErroPipeline(f"Elemento repetido no zip: {nome}")
            if membro.file_size > TETO_OBJ:
                raise ErroPipeline(f"Elemento grande demais no zip: {nome}")
            total += membro.file_size
            if total > TETO_EXTRAIDO:
                raise ErroPipeline("Conteúdo do zip maior que o teto de extração.")
            vistos.add(nome)
            with pacote.open(membro) as origem, (destino / nome).open("wb") as saida:
                while bloco := origem.read(BLOCO):
                    saida.write(bloco)
    if not vistos:
        raise ErroPipeline("Nenhum arquivo FJ<n>.obj no zip.")
    marca.write_text(sha_zip + "\n", encoding="ascii")
    return destino


# --------------------------------------------------------------------------- texto


def normalizar(texto: str) -> str:
    """Chave de comparação: minúsculas, sem acento, só letras e dígitos separados por espaço."""
    decomposto = unicodedata.normalize("NFKD", texto.lower())
    sem_acento = "".join(c for c in decomposto if not unicodedata.combining(c))
    return NAO_ALFANUMERICO.sub(" ", sem_acento).strip()


def sanear(texto: str) -> str:
    """Texto de terceiro para exibição: NFC, sem caractere de controle, espaço único, teto."""
    limpo = unicodedata.normalize("NFC", texto)
    limpo = "".join(" " if unicodedata.category(c)[0] == "C" else c for c in limpo)
    limpo = ESPACOS.sub(" ", limpo).strip()
    return limpo[:TAMANHO_NOME].rstrip()


def titulo(texto: str) -> str:
    limpo = sanear(texto)
    return limpo[:1].upper() + limpo[1:] if limpo else limpo


def limpar_paragrafos(bruto: str) -> list[str]:
    """Parágrafos de um texto de terceiro, prontos para exibir como texto puro.

    Corta em título de seção que tenha vazado, tira caractere de controle, parênteses que
    ficaram vazios (a fonte remove a pronúncia e deixa o resto) e espaço antes de pontuação.
    """
    corpo = TITULO_VAZADO.split(unicodedata.normalize("NFC", bruto), maxsplit=1)[0]
    paragrafos: list[str] = []
    for linha in corpo.split("\n"):
        limpo = "".join(" " if unicodedata.category(c)[0] == "C" else c for c in linha)
        limpo = PARENTESES_VAZIOS.sub("", limpo)
        limpo = ABRE_COM_PONTUACAO.sub("(", limpo)
        limpo = ESPACO_ANTES_DE_PONTUACAO.sub(r"\1", limpo)
        limpo = BARRA_DE_TABELA.sub("", ESPACOS.sub(" ", limpo).strip()).strip()
        if limpo:
            paragrafos.append(limpo)
    return paragrafos


def conferir_texto(texto: str, origem: str) -> str:
    """O texto cabe no que a página aceita? Senão a geração para aqui, e não na tela do associado."""
    if not texto or len(texto) > TETO_TEXTO_PAGINA or texto.count("\n") + 1 > TETO_PARAGRAFOS:
        raise ErroPipeline(f"{origem}: texto vazio ou acima do que a página aceita "
                           f"({TETO_TEXTO_PAGINA} caracteres, {TETO_PARAGRAFOS} parágrafos).")
    return texto


def texto_descritivo(bruto: str, teto: int = TETO_TEXTO) -> tuple[str, bool]:
    """(texto, cortado): frases inteiras da introdução até o teto; parágrafos separados por \\n."""
    saida: list[str] = []
    total = 0
    cortado = False
    paragrafos = limpar_paragrafos(bruto)
    for posicao, paragrafo in enumerate(paragrafos):
        linha: list[str] = []
        for frase in FIM_DE_FRASE.split(paragrafo):
            if total + len(frase) + 1 > teto:
                cortado = True
                if not saida and not linha:
                    # A primeira frase já passa do teto: corta na palavra e marca.
                    linha.append(frase[:teto].rsplit(" ", 1)[0].rstrip(",;:(") + "…")
                break
            linha.append(frase)
            total += len(frase) + 1
        if linha:
            saida.append(" ".join(linha))
        if cortado:
            break
        if len(saida) >= TETO_PARAGRAFOS:
            cortado = posicao + 1 < len(paragrafos)
            break
    return "\n".join(saida), cortado


def resumo_curto(texto: str) -> str:
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()[:16]


def ler_tsv(caminho: Path, colunas: tuple[str, ...]) -> list[dict[str, str]]:
    with caminho.open(encoding="utf-8", newline="") as arquivo:
        leitor = csv.DictReader(arquivo, delimiter="\t")
        if leitor.fieldnames is None or any(c not in leitor.fieldnames for c in colunas):
            raise ErroPipeline(f"{caminho.name}: colunas esperadas {colunas}, obtidas {leitor.fieldnames}.")
        return [{c: (linha.get(c) or "").strip() for c in colunas} for linha in leitor]


# --------------------------------------------------------------------------- estruturas


def numero_fma(conceito: str) -> int:
    return int(conceito[3:])


def ordem_elemento(elemento: str) -> tuple[int, str]:
    """Ordem estável dos elementos: número e, depois, o sufixo de espelhado."""
    corpo = elemento[2:]
    return (int(corpo.rstrip("M")), corpo[-1:] if corpo.endswith("M") else "")


def montar_estruturas() -> tuple[dict[str, list[str]], dict[str, str], dict[str, str]]:
    """Devolve (estrutura -> elementos FJ, conceito -> nome em inglês, filho -> pai na IS-A)."""
    base = FONTES / "bodyparts3d"
    elementos = ler_tsv(base / "isa_element_parts.txt", ("concept id", "name", "element file id"))
    relacoes = ler_tsv(base / "isa_inclusion_relation_list.txt", ("parent id", "parent name", "child id", "child name"))
    conceitos = ler_tsv(base / "isa_parts_list_e.txt", ("concept id", "en"))

    nomes: dict[str, str] = {}
    for linha in conceitos:
        if ID_CONCEITO.fullmatch(linha["concept id"]):
            nomes[linha["concept id"]] = linha["en"]
    pai: dict[str, str] = {}
    for linha in relacoes:
        if ID_CONCEITO.fullmatch(linha["child id"]) and ID_CONCEITO.fullmatch(linha["parent id"]):
            pai[linha["child id"]] = linha["parent id"]
            nomes.setdefault(linha["parent id"], linha["parent name"])
            nomes.setdefault(linha["child id"], linha["child name"])

    por_conceito: dict[str, set[str]] = defaultdict(set)
    for linha in elementos:
        if not ID_CONCEITO.fullmatch(linha["concept id"]) or not ID_ELEMENTO.fullmatch(linha["element file id"]):
            raise ErroPipeline(f"isa_element_parts.txt: identificador inválido em {linha}.")
        por_conceito[linha["concept id"]].add(linha["element file id"])
        nomes.setdefault(linha["concept id"], linha["name"])

    # Conceito mais específico de cada elemento = o que agrupa menos elementos (empate: menor id).
    escolhido: dict[str, str] = {}
    for conceito, grupo in por_conceito.items():
        chave = (len(grupo), numero_fma(conceito))
        for elemento in grupo:
            atual = escolhido.get(elemento)
            if atual is None or chave < (len(por_conceito[atual]), numero_fma(atual)):
                escolhido[elemento] = conceito
    estruturas: dict[str, list[str]] = defaultdict(list)
    for elemento, conceito in escolhido.items():
        estruturas[conceito].append(elemento)
    for grupo in estruturas.values():
        grupo.sort(key=ordem_elemento)
    return dict(estruturas), nomes, pai


def ancestrais_partof() -> dict[str, set[str]]:
    """Elemento FJ -> conceitos da árvore PART-OF que o contêm (para classificar por sistema)."""
    linhas = ler_tsv(FONTES / "bodyparts3d" / "partof_element_parts.txt", ("concept id", "name", "element file id"))
    por_elemento: dict[str, set[str]] = defaultdict(set)
    for linha in linhas:
        if ID_CONCEITO.fullmatch(linha["concept id"]) and ID_ELEMENTO.fullmatch(linha["element file id"]):
            por_elemento[linha["element file id"]].add(linha["concept id"])
    return por_elemento


def arvore_partof() -> tuple[dict[str, str], dict[str, str], dict[str, set[str]]]:
    """(filho -> pai, conceito -> nome em inglês, conceito -> elementos FJ) da árvore PART-OF."""
    base = FONTES / "bodyparts3d"
    relacoes = ler_tsv(base / "partof_inclusion_relation_list.txt", ("parent id", "parent name", "child id", "child name"))
    conceitos = ler_tsv(base / "partof_parts_list_e.txt", ("concept id", "en"))
    elementos = ler_tsv(base / "partof_element_parts.txt", ("concept id", "name", "element file id"))
    pai: dict[str, str] = {}
    nomes: dict[str, str] = {}
    for linha in conceitos:
        if ID_CONCEITO.fullmatch(linha["concept id"]):
            nomes[linha["concept id"]] = linha["en"]
    for linha in relacoes:
        if ID_CONCEITO.fullmatch(linha["child id"]) and ID_CONCEITO.fullmatch(linha["parent id"]):
            pai[linha["child id"]] = linha["parent id"]
            nomes.setdefault(linha["parent id"], linha["parent name"])
            nomes.setdefault(linha["child id"], linha["child name"])
    do_conceito: dict[str, set[str]] = defaultdict(set)
    for linha in elementos:
        if ID_CONCEITO.fullmatch(linha["concept id"]) and ID_ELEMENTO.fullmatch(linha["element file id"]):
            do_conceito[linha["concept id"]].add(linha["element file id"])
            nomes.setdefault(linha["concept id"], linha["name"])
    return pai, nomes, do_conceito


def parte_de(
    conceito: str,
    elementos: list[str],
    pai_parte: dict[str, str],
    elementos_parte: dict[str, set[str]],
    por_elemento: dict[str, set[str]],
) -> str | None:
    """Conceito da PART-OF que contém a estrutura.

    Estrutura que é nó da árvore: o pai dela. Senão, o conceito mais específico que contém
    todos os elementos da estrutura (o que agrupa menos elementos; empate: menor id).
    """
    if conceito in pai_parte:
        return pai_parte[conceito]
    grupo = set(elementos)
    candidatos = [
        c
        for c in por_elemento.get(elementos[0], ())
        if c != conceito and grupo <= elementos_parte[c] and len(elementos_parte[c]) > len(grupo)
    ]
    if not candidatos:
        return None
    return min(candidatos, key=lambda c: (len(elementos_parte[c]), numero_fma(c)))


def cadeia(conceito: str, pai: dict[str, str]) -> list[str]:
    """Ancestrais na IS-A, do mais próximo ao mais distante, com proteção contra ciclo."""
    vistos: list[str] = []
    atual = pai.get(conceito)
    while atual and atual not in vistos and len(vistos) < 64:
        vistos.append(atual)
        atual = pai.get(atual)
    return vistos


# --------------------------------------------------------------------------- sistemas


def carregar_sistemas() -> tuple[list[dict], dict, list[str]]:
    dados = json.loads((RAIZ / "sistemas.json").read_text(encoding="utf-8"))
    sistemas = []
    for item in dados["sistemas"]:
        if not re.fullmatch(r"[a-z]{3,16}", item["id"]):
            raise ErroPipeline(f"sistemas.json: id inválido {item['id']!r}.")
        sistemas.append(
            {
                "id": item["id"],
                "nome": sanear(item["nome"]),
                "palavras": [re.compile(p) for p in item.get("palavras", [])],
                "ancestrais": set(item.get("ancestrais", [])),
            }
        )
    padrao = [str(s) for s in dados.get("padrao", [])]
    conhecidos = {s["id"] for s in sistemas} | {dados["outros"]["id"]}
    if not padrao or len(set(padrao)) != len(padrao) or any(s not in conhecidos for s in padrao):
        raise ErroPipeline("sistemas.json: 'padrao' vazio, repetido ou com sistema desconhecido.")
    return sistemas, dados["outros"], padrao


def classificar(nome_en: str, ancestrais: set[str], sistemas: list[dict], outros: dict) -> tuple[str, str]:
    chave = normalizar(nome_en)
    for sistema in sistemas:
        if any(p.search(chave) for p in sistema["palavras"]):
            return sistema["id"], "palavra"
    for sistema in sistemas:
        if sistema["ancestrais"] & ancestrais:
            return sistema["id"], "ancestral"
    return outros["id"], "sobra"


# --------------------------------------------------------------------------- nomes


class Terminologia:
    """TA2 (latim, inglês, português) do Z-Anatomy + ponte e rótulos do Wikidata."""

    def __init__(self) -> None:
        self.termos: dict[str, tuple[str, str, str]] = {}  # ta2 -> (inglês, latim, português)
        self.por_ingles: dict[str, str] = {}
        self.ponte: dict[str, set[str]] = defaultdict(set)  # FMA -> ids TA2
        self.por_ta2: dict[str, set[str]] = defaultdict(set)  # id TA2 -> FMA (a ponte ao contrário)
        self.wd_ingles: dict[str, str] = {}
        self.wd_portugues: dict[str, str] = {}  # FMA -> rótulo pt do Wikidata
        self._ler_ta2()
        self._ler_wikidata()

    def _ler_ta2(self) -> None:
        caminho = FONTES / "zanatomy" / "TA2.csv"
        with caminho.open(encoding="utf-8-sig", newline="") as arquivo:
            # O arquivo começa com uma linha vazia depois do BOM; linhas em branco não contam.
            linhas = [limpa for linha in arquivo if (limpa := linha.rstrip("\r\n")).strip()]
        if not linhas:
            raise ErroPipeline("TA2.csv vazio.")
        # Cada linha é uma única célula entre aspas, com os campos separados por ';'.
        cabecalho = linhas[0].strip('"').split(";")
        esperado = ["TA2ID", "English", "Latin"]
        if cabecalho[:3] != esperado or "Portugues" not in cabecalho:
            raise ErroPipeline(f"TA2.csv: cabeçalho inesperado {cabecalho}.")
        coluna_pt = cabecalho.index("Portugues")
        for linha in linhas[1:]:
            campos = linha.strip('"').split(";")
            if len(campos) <= coluna_pt or not campos[0].strip():
                continue
            identificador = campos[0].strip()
            self.termos[identificador] = (sanear(campos[1]), sanear(campos[2]), sanear(campos[coluna_pt]))
            chave = normalizar(campos[1])
            if chave:
                self.por_ingles.setdefault(chave, identificador)

    def _ler_wikidata(self) -> None:
        base = FONTES / "wikidata"
        for nome in ("ta2.csv", "ta98.csv"):
            with (base / nome).open(encoding="utf-8", newline="") as arquivo:
                for linha in csv.DictReader(arquivo):
                    ta2, fma = (linha.get("ta2") or "").strip(), (linha.get("fma") or "").strip()
                    if ta2 and fma.isdigit():
                        self.ponte["FMA" + fma].add(ta2)
                        self.por_ta2[ta2].add("FMA" + fma)
                    ingles = normalizar(linha.get("en") or "")
                    if ta2 and ingles:
                        self.wd_ingles.setdefault(ingles, ta2)
                    rotulo = (linha.get("ptbr") or "").strip() or (linha.get("pt") or "").strip()
                    if fma.isdigit() and rotulo:
                        self.wd_portugues.setdefault("FMA" + fma, rotulo)
        with (base / "fma_pt.csv").open(encoding="utf-8", newline="") as arquivo:
            for linha in csv.DictReader(arquivo):
                fma = (linha.get("fma") or "").strip()
                rotulo = (linha.get("ptbr") or "").strip() or (linha.get("pt") or "").strip()
                if fma.isdigit() and rotulo:
                    self.wd_portugues.setdefault("FMA" + fma, rotulo)

    @staticmethod
    def variantes(nome_en: str) -> list[str]:
        """Formas do nome, da mais fiel à mais solta.

        Primeiro o nome inteiro (há termos em que o lado faz parte do nome, como a artéria
        coronária direita); depois sem o lado, com e sem o substantivo genérico que a TA2 omite.
        """
        inteiro = normalizar(nome_en)
        base = normalizar(LADO.sub(" ", nome_en))
        formas = [inteiro, base]
        for sufixo in (" muscle", " bone"):
            formas.append(base[: -len(sufixo)] if base.endswith(sufixo) else base + sufixo)
        if base.startswith("set of "):
            formas.append(base[7:])
        return [f for f in dict.fromkeys(formas) if f]

    def achar(self, conceito: str, nome_en: str) -> tuple[str, str] | None:
        """(fonte, id TA2) do termo que corresponde ao conceito, ou None."""
        candidatos = sorted(t for t in self.ponte.get(conceito, ()) if t in self.termos and self.termos[t][2])
        if candidatos:
            formas = set(self.variantes(nome_en))
            exatos = [t for t in candidatos if normalizar(self.termos[t][0]) in formas]
            return "ponte", (exatos or candidatos)[0]
        for forma in self.variantes(nome_en):
            ta2 = self.por_ingles.get(forma)
            if ta2 and self.termos[ta2][2]:
                return "nome", ta2
            ta2 = self.wd_ingles.get(forma)
            if ta2 and ta2 in self.termos and self.termos[ta2][2]:
                return "nome", ta2
        return None


def sem_lado(nome_en: str) -> str:
    return normalizar(LADO.sub(" ", nome_en))


def id_da_linha(linha: dict[str, str]) -> str | None:
    """Identificador de uma linha de captura: coluna `fma` (só o número) ou `id` (FMA… ou UBERON…)."""
    fma = (linha.get("fma") or "").strip()
    if "id" not in linha:
        return "FMA" + fma if fma.isdigit() else None
    identificador = (linha.get("id") or "").strip()
    return identificador if ID_NO.fullmatch(identificador) else None


def ler_apelidos(capturas: tuple[str, ...] = ("",)) -> dict[str, list[str]]:
    """Conceito -> apelidos em português do Wikidata (CC0), saneados, em ordem estável."""
    achados: dict[str, list[str]] = defaultdict(list)
    for sufixo in capturas:
        with (FONTES / "wikidata" / f"apelidos_pt{sufixo}.csv").open(encoding="utf-8", newline="") as arquivo:
            for linha in csv.DictReader(arquivo):
                conceito, apelido = id_da_linha(linha), sanear(linha.get("apelido") or "")
                if conceito and apelido and len(apelido) <= TAMANHO_APELIDO and not any(c.isdigit() for c in apelido):
                    achados[conceito].append(titulo(apelido))
    return {c: sorted(dict.fromkeys(lista), key=lambda a: (normalizar(a), a)) for c, lista in achados.items()}


class Descricoes:
    """Texto descritivo por conceito: captura da Wikipédia + tradução versionada + camada da APM.

    `capturas` são os sufixos dos arquivos de captura, na ordem de preferência: `("",)` é a do
    corpo masculino; o feminino lê `("", "-fem")`. Quando o mesmo artigo está em duas capturas
    vale a primeira, para a ficha dizer o mesmo nos dois corpos.
    """

    def __init__(self, capturas: tuple[str, ...] = ("",)) -> None:
        self.artigo_do_conceito: dict[tuple[str, str], str] = {}  # (conceito, idioma) -> título pedido
        self.artigos: dict[str, dict[str, dict]] = {"pt": {}, "en": {}}  # idioma -> título pedido -> artigo
        self.capturado_em: dict[str, str] = {}
        self.redirects_recusados: list[str] = []
        self.traducoes: dict[str, dict[str, str]] = {}
        self.pendentes: dict[str, dict[str, str]] = {}
        self.usados: dict[str, dict[str, object]] = {}  # chave do artigo -> entrada de saída
        for sufixo in capturas:
            self._ler_ligacoes(sufixo)
            for idioma in ("pt", "en"):
                self._ler_captura(idioma, sufixo)
        self._ler_traducoes()

    def _ler_ligacoes(self, sufixo: str) -> None:
        with (FONTES / "wikidata" / f"artigos{sufixo}.csv").open(encoding="utf-8", newline="") as arquivo:
            for linha in csv.DictReader(arquivo):
                conceito, idioma, nome = id_da_linha(linha), (linha.get("idioma") or "").strip(), linha.get("titulo") or ""
                if conceito and idioma in ("pt", "en") and nome:
                    self.artigo_do_conceito.setdefault((conceito, idioma), nome)

    @staticmethod
    def _redirect_aceito(pedido: str, pagina: str, idioma: str) -> bool:
        """Só aceita o redirect do artigo "humano" para o artigo geral do mesmo órgão.

        "Coração humano" -> "Coração" fala da mesma coisa; "Veia cardíaca maior" -> "Veia"
        ou "Eleventh rib" -> "Rib cage" trocariam o assunto, e ficam fora.
        """
        a, b = normalizar(pedido), normalizar(pagina)
        if idioma == "pt":
            return a in (b + " humano", b + " humana")
        return a == "human " + b

    def _ler_captura(self, idioma: str, sufixo: str) -> None:
        nome = f"{idioma}{sufixo}.json"
        dados = json.loads((FONTES / "wikipedia" / nome).read_text(encoding="utf-8"))
        # Com mais de uma captura, a data informada é a da mais recente.
        self.capturado_em[idioma] = max(self.capturado_em.get(idioma, ""), str(dados["capturado_em"]))
        for artigo in dados["artigos"]:
            pedido, pagina = str(artigo["titulo"]), str(artigo["pagina"])
            if not isinstance(artigo["pageid"], int) or not isinstance(artigo["revid"], int):
                raise ErroPipeline(f"wikipedia/{nome}: artigo sem pageid ou revid ({pedido}).")
            if pedido in self.artigos[idioma]:
                continue
            if pedido != pagina and not self._redirect_aceito(pedido, pagina, idioma):
                self.redirects_recusados.append(f"{idioma}: {pedido} -> {pagina}")
                continue
            self.artigos[idioma][pedido] = artigo

    def _ler_traducoes(self) -> None:
        caminho = CONTEUDO / "traducoes-en-pt.json"
        if not caminho.is_file():
            return
        dados = json.loads(caminho.read_text(encoding="utf-8"))
        for revid, entrada in dados.get("traducoes", {}).items():
            if not REVID.fullmatch(str(revid)) or not isinstance(entrada, dict):
                raise ErroPipeline(f"traducoes-en-pt.json: entrada inválida ({revid!r}).")
            self.traducoes[str(revid)] = entrada

    def _entrada(self, idioma: str, pedido: str) -> str | None:
        """Chave do artigo pronto para sair, ou None (sem texto útil ou tradução pendente)."""
        artigo = self.artigos[idioma].get(pedido)
        if artigo is None:
            return None
        chave = f"{idioma}:{artigo['pageid']}"
        if chave in self.usados:
            return chave
        texto, cortado = texto_descritivo(str(artigo["texto"]))
        if len(texto) < MINIMO_TEXTO:
            return None
        if idioma == "en":
            revid, resumo = str(artigo["revid"]), resumo_curto(texto)
            traducao = self.traducoes.get(revid)
            if traducao is None or traducao.get("sha") != resumo or not str(traducao.get("pt") or "").strip():
                self.pendentes[revid] = {"titulo": str(artigo["pagina"]), "sha": resumo, "en": texto}
                return None
            texto = "\n".join(limpar_paragrafos(str(traducao["pt"]))[:TETO_PARAGRAFOS])[:TETO_TEXTO_APM].rstrip()
            if len(texto) < MINIMO_TEXTO:
                raise ErroPipeline(f"traducoes-en-pt.json: tradução vazia para a revisão {revid}.")
        entrada: dict[str, object] = {"o": idioma, "ti": sanear(str(artigo["pagina"])), "r": artigo["revid"],
                                      "t": conferir_texto(texto, f"artigo {chave}")}
        if cortado:
            entrada["c"] = 1
        self.usados[chave] = entrada
        return chave

    def de(self, conceito: str) -> str | None:
        """Artigo do próprio conceito: português primeiro; inglês (traduzido) na falta."""
        for idioma in ("pt", "en"):
            pedido = self.artigo_do_conceito.get((conceito, idioma))
            if pedido:
                chave = self._entrada(idioma, pedido)
                if chave:
                    return chave
        return None


def ler_camada_apm(conhecidos: set[str], secao: str | None = None) -> tuple[dict[str, dict[str, str]], dict[str, str]]:
    """(nomes, textos) corrigidos pela APM, por conceito. Arquivo ausente = camada vazia.

    As chaves `nomes` e `textos` da raiz são do corpo masculino; as do corpo feminino ficam
    dentro de `secao` ("feminino"). A correção vale para a ficha do corpo em que foi feita.
    """
    caminho = CONTEUDO / "apm.json"
    if not caminho.is_file():
        return {}, {}
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    if secao is not None:
        dados = dados.get(secao) or {}
        if not isinstance(dados, dict):
            raise ErroPipeline(f"apm.json: a seção {secao!r} não é um objeto.")
    nomes: dict[str, dict[str, str]] = {}
    textos: dict[str, str] = {}
    for conceito, entrada in dados.get("nomes", {}).items():
        if conceito not in conhecidos or not isinstance(entrada, dict) or not sanear(str(entrada.get("pt") or "")):
            raise ErroPipeline(f"apm.json: nome inválido ou conceito desconhecido ({conceito!r}).")
        nomes[conceito] = {"pt": titulo(str(entrada["pt"])), "f": "apm"}
        if sanear(str(entrada.get("la") or "")):
            nomes[conceito]["la"] = titulo(str(entrada["la"]))
    for conceito, bruto in dados.get("textos", {}).items():
        texto = "\n".join(limpar_paragrafos(str(bruto)))
        if conceito not in conhecidos or not (MINIMO_TEXTO <= len(texto) <= TETO_TEXTO_APM):
            raise ErroPipeline(f"apm.json: texto fora do tamanho ou conceito desconhecido ({conceito!r}).")
        textos[conceito] = conferir_texto(texto, f"apm.json ({conceito})")
    return nomes, textos


def conferir_creditos(arquivo: str, linhas: Iterable[object], teto: int) -> None:
    """Cada linha de crédito tem de caber no que a página aceita; senão ela recusaria o arquivo inteiro."""
    for linha in linhas:
        texto = str(linha).strip()
        if not texto or len(texto) > teto:
            raise ErroPipeline(f"{arquivo}: linha de crédito vazia ou com mais de {teto} caracteres ({len(texto)}): {texto[:60]}…")


def lado_de(nome_en: str) -> str | None:
    lados = {achado.lower() for achado in LADO.findall(nome_en)}
    if lados == {"left"}:
        return "E"
    if lados == {"right"}:
        return "D"
    return None


# --------------------------------------------------------------------------- saída


def gravar_json(caminho: Path, dados: object, compacto: bool) -> str:
    """Grava JSON determinístico (chaves ordenadas, sem data) e devolve o sha256."""
    caminho.parent.mkdir(parents=True, exist_ok=True)
    if compacto:
        texto = json.dumps(dados, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    else:
        texto = json.dumps(dados, ensure_ascii=False, sort_keys=True, indent=2)
    caminho.write_text(texto + "\n", encoding="utf-8")
    return hashlib.sha256((texto + "\n").encode("utf-8")).hexdigest()


def nome_de_conceito(conceito: str, nome_en: str, terminologia: Terminologia) -> dict[str, str] | None:
    """Entrada de `termos` para um conceito sem malha (grupo, região, tipo), ou None."""
    achado = terminologia.achar(conceito, nome_en)
    if achado:
        fonte, ta2 = achado
        _, latim, portugues = terminologia.termos[ta2]
        return {"pt": titulo(portugues), "la": titulo(latim), "f": fonte, "ta2": ta2}
    if conceito in terminologia.wd_portugues:
        return {"pt": titulo(terminologia.wd_portugues[conceito]), "f": "wikidata"}
    return None


def executar(saida: Path, com_malhas: bool, traducao_pendente: bool) -> int:
    fontes = conferir_fontes()
    malhas = json.loads((FONTES / "malhas.json").read_text(encoding="utf-8"))

    pasta_obj: Path | None = None
    if com_malhas:
        zip_malhas = baixar_zip(malhas)
        pasta_obj = extrair_malhas(zip_malhas, malhas["sha256"])

    estruturas, nomes, pai = montar_estruturas()
    partof = ancestrais_partof()
    pai_parte, nomes_parte, elementos_parte = arvore_partof()
    sistemas, outros, padrao = carregar_sistemas()
    terminologia = Terminologia()
    apelidos = ler_apelidos()
    descricoes = Descricoes()

    def nome_en_de(conceito: str) -> str:
        return nomes.get(conceito) or nomes_parte.get(conceito) or ""

    if pasta_obj is not None:
        faltando = sorted(e for grupo in estruturas.values() for e in grupo if not (pasta_obj / f"{e}.obj").is_file())
        if faltando:
            raise ErroPipeline(f"{len(faltando)} elementos sem malha no zip (ex.: {faltando[:5]}).")

    indice: list[dict] = []
    termos: dict[str, dict[str, object]] = {}
    plano: dict[str, list[dict]] = defaultdict(list)
    fontes_nome: Counter[str] = Counter()
    como_classificou: Counter[str] = Counter()
    por_sistema: Counter[str] = Counter()
    elementos_por_fonte: Counter[str] = Counter()
    sem_nome: list[str] = []
    sobras: list[str] = []
    sistema_de: dict[str, str] = {}
    texto_de: dict[str, dict[str, str]] = {}
    origem_texto: Counter[str] = Counter()
    texto_por_sistema: dict[str, Counter[str]] = defaultdict(Counter)
    sem_texto: list[dict[str, str]] = []
    sem_parte: list[str] = []

    for conceito in sorted(estruturas, key=numero_fma):
        elementos = estruturas[conceito]
        nome_en = nomes.get(conceito, "")
        if not nome_en:
            raise ErroPipeline(f"Conceito sem nome em inglês: {conceito}")
        acima = cadeia(conceito, pai)
        ancestrais = set(acima) | {conceito}
        for elemento in elementos:
            ancestrais |= partof.get(elemento, set())
        sistema, como = classificar(nome_en, ancestrais, sistemas, outros)
        como_classificou[como] += 1
        por_sistema[sistema] += 1
        sistema_de[conceito] = sistema
        if como == "sobra":
            sobras.append(nome_en)

        entrada: dict[str, object] = {"id": conceito, "s": sistema, "en": titulo(nome_en)}
        lado = lado_de(nome_en)
        if lado:
            entrada["l"] = lado
        contem = parte_de(conceito, elementos, pai_parte, elementos_parte, partof)
        if contem:
            entrada["p"] = contem
        else:
            sem_parte.append(nome_en)
        if acima:
            entrada["t"] = acima[0]
        indice.append(entrada)
        plano[sistema].append({"id": conceito, "objs": [f"{e}.obj" for e in elementos]})

        achado = terminologia.achar(conceito, nome_en)
        if achado:
            fonte, ta2 = achado
            ingles, latim, portugues = terminologia.termos[ta2]
            termos[conceito] = {"pt": titulo(portugues), "la": titulo(latim), "f": fonte, "ta2": ta2}
            if LADO.search(ingles):
                # O termo já traz o lado no nome: não repetir como campo separado.
                entrada.pop("l", None)
        elif conceito in terminologia.wd_portugues:
            fonte = "wikidata"
            termos[conceito] = {"pt": titulo(terminologia.wd_portugues[conceito]), "f": fonte}
        else:
            fonte = "sem"
            for ancestral in acima[:NIVEIS_GRUPO]:
                do_grupo = terminologia.achar(ancestral, nomes.get(ancestral, ""))
                if do_grupo:
                    # O nome é do grupo, não da estrutura: vai em campo próprio ('g').
                    termos[conceito] = {"g": titulo(terminologia.termos[do_grupo[1]][2])}
                    fonte = "grupo"
                    break
            if fonte == "sem":
                sem_nome.append(nome_en)
        fontes_nome[fonte] += 1
        elementos_por_fonte[fonte] += len(elementos)

        # Quando a estrutura é só o lado de um conceito ("left femur" de "femur"), o conceito
        # sem lado fala exatamente dela: apelidos e texto valem. Um nível acima disso já é o
        # grupo, e o texto sai marcado como sendo "sobre" o grupo.
        mesmo = acima[0] if acima and sem_lado(nome_en) == normalizar(nomes.get(acima[0], "")) else None
        vistos = {normalizar(str(termos.get(conceito, {}).get("pt", ""))), normalizar(nome_en)}
        proprios: list[str] = []
        for origem_apelido in (conceito, mesmo):
            for apelido in apelidos.get(origem_apelido or "", ()):
                if normalizar(apelido) not in vistos:
                    vistos.add(normalizar(apelido))
                    proprios.append(apelido)
        if proprios:
            termos.setdefault(conceito, {})["ap"] = proprios[:TETO_APELIDOS]

        grupo = acima[1] if mesmo and len(acima) > 1 else (acima[0] if acima and not mesmo else None)
        for candidato, herdado in ((conceito, False), (mesmo, False), (grupo, True)):
            chave = descricoes.de(candidato) if candidato else None
            if chave:
                texto_de[conceito] = {"a": chave, **({"de": candidato} if herdado else {})}
                break
        if conceito in texto_de:
            rotulo = ("grupo-" if "de" in texto_de[conceito] else "") + texto_de[conceito]["a"].split(":")[0]
        else:
            rotulo = "sem"
            sem_texto.append({"id": conceito, "en": titulo(nome_en), "s": sistema})
        origem_texto[rotulo] += 1
        texto_por_sistema[sistema][rotulo] += 1

    # ---- conceitos sem malha própria, para a navegação ("parte de" inteira; "tipo" até 3 níveis)
    ids_estruturas = set(estruturas)
    estruturas_do_tipo: Counter[str] = Counter()
    for conceito in ids_estruturas:
        estruturas_do_tipo.update(cadeia(conceito, pai))
    usados: set[str] = set()
    for entrada in indice:
        atual = entrada.get("p")
        passos = 0
        while atual and atual not in usados and passos < 64:
            usados.add(str(atual))
            atual = pai_parte.get(str(atual))
            passos += 1
        usados.update(
            c for c in cadeia(str(entrada["id"]), pai)[:NIVEIS_TIPO] if estruturas_do_tipo[c] <= TETO_ESTRUTURAS_DO_TIPO
        )
    usados.update(str(v["de"]) for v in texto_de.values() if "de" in v)
    conceitos: list[dict[str, str]] = []
    for conceito in sorted(usados - ids_estruturas, key=numero_fma):
        nome_en = nome_en_de(conceito)
        if not nome_en:
            raise ErroPipeline(f"Conceito de navegação sem nome em inglês: {conceito}")
        registro = {"id": conceito, "en": titulo(nome_en)}
        if conceito in pai_parte:
            registro["p"] = pai_parte[conceito]
        if pai.get(conceito) in usados:
            registro["t"] = pai[conceito]
        conceitos.append(registro)
        nome_pt = nome_de_conceito(conceito, nome_en, terminologia)
        if nome_pt:
            termos[conceito] = dict(nome_pt)
        if conceito not in texto_de:
            chave = descricoes.de(conceito)
            if chave:
                texto_de[conceito] = {"a": chave}
    conhecidos = ids_estruturas | {c["id"] for c in conceitos}
    for entrada in indice:
        # "tipo" só aponta para conceito que está na tabela (ou para outra estrutura).
        if entrada.get("t") not in conhecidos:
            entrada.pop("t", None)
        if "p" in entrada and entrada["p"] not in conhecidos:
            raise ErroPipeline(f"'parte de' aponta para conceito fora do índice: {entrada}")

    # ---- camada da APM: prevalece sobre nome e texto de fonte aberta
    nomes_apm, textos_apm = ler_camada_apm(conhecidos)
    for conceito, nome_apm in nomes_apm.items():
        anterior = termos.get(conceito, {})
        termos[conceito] = {**nome_apm, **({"ap": anterior["ap"]} if "ap" in anterior else {})}
    for conceito in textos_apm:
        texto_de[conceito] = {"apm": "1"}

    if descricoes.pendentes:
        gravar_json(
            CACHE / "traducoes-pendentes.json",
            {"pendentes": dict(sorted(descricoes.pendentes.items(), key=lambda par: int(par[0])))},
            compacto=False,
        )
        if not traducao_pendente:
            raise ErroPipeline(
                f"{len(descricoes.pendentes)} artigos em inglês sem tradução em conteudo/traducoes-en-pt.json "
                "(lista em .cache/traducoes-pendentes.json). Traduza ou rode com --traducao-pendente."
            )

    ordem = {s["id"]: posicao for posicao, s in enumerate(sistemas)}
    ordem[outros["id"]] = len(sistemas)
    indice.sort(key=lambda e: (ordem[str(e["s"])], str(e["en"]).lower(), numero_fma(str(e["id"]))))
    lista_sistemas = [
        {"id": s["id"], "nome": s["nome"], "estruturas": por_sistema[s["id"]]}
        for s in [*sistemas, {"id": outros["id"], "nome": sanear(outros["nome"])}]
        if por_sistema[s["id"]]
    ]

    origem = {
        "bodyparts3d": {"versao": "4.0", "zip_sha256": malhas["sha256"]},
        "zanatomy_commit": (FONTES / "zanatomy" / "COMMIT").read_text(encoding="ascii").strip(),
        "ta2_csv_sha256": fontes["zanatomy/TA2.csv"],
    }
    sha_indice = gravar_json(
        saida / "indice.json",
        {
            "versao": 2,
            "licenca": "CC BY 4.0",
            "atribuicao": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
            "origem": origem,
            "sistemas": lista_sistemas,
            "estruturas": indice,
            "conceitos": conceitos,
        },
        compacto=True,
    )
    atribuicao_termos = [
        "Z-Anatomy (tabela de termos TA2, tradução para o português de Ana Teresa Bigio) — CC BY-SA 4.0",
        "Wikidata (ponte de identificadores FMA–TA2, rótulos e apelidos) — CC0",
    ]
    if nomes_apm:
        atribuicao_termos.append("Associação Paulista de Medicina (nomes revistos) — CC BY-SA 4.0")
    sha_termos = gravar_json(
        saida / "termos-pt.json",
        {
            "versao": 2,
            "licenca": "CC BY-SA 4.0",
            "url_licenca": URL_BY_SA,
            "atribuicao": atribuicao_termos,
            "alteracoes": "Termos selecionados e associados às estruturas do BodyParts3D; lateralidade separada; texto normalizado.",
            "origem": origem,
            "termos": termos,
        },
        compacto=True,
    )
    artigos_usados = {str(v["a"]) for v in texto_de.values() if "a" in v}
    atribuicao_textos = [
        "Wikipédia em português (introdução dos artigos indicados em cada texto) — CC BY-SA 4.0",
        "Wikipédia em inglês (introdução dos artigos indicados, traduzida automaticamente para o português) — CC BY-SA 4.0",
    ]
    if textos_apm:
        atribuicao_textos.append("Associação Paulista de Medicina (textos revistos) — CC BY-SA 4.0")
    sha_descricoes = gravar_json(
        saida / "descricoes-pt.json",
        {
            "versao": 1,
            "licenca": "CC BY-SA 4.0",
            "url_licenca": URL_BY_SA,
            "atribuicao": atribuicao_textos,
            "alteracoes": (
                "Só a introdução de cada artigo, cortada em fim de frase e limpa de marcação; os artigos em inglês "
                "foram traduzidos automaticamente para o português, sem revisão; texto associado às estruturas do BodyParts3D."
            ),
            "capturado_em": descricoes.capturado_em,
            "artigos": {chave: descricoes.usados[chave] for chave in sorted(artigos_usados)},
            "conceitos": {c: texto_de[c] for c in sorted(texto_de, key=numero_fma) if "a" in texto_de[c]},
            "apm": {c: {"t": textos_apm[c]} for c in sorted(textos_apm, key=numero_fma)},
        },
        compacto=True,
    )
    gravar_json(
        CACHE / "plano.json",
        {"padrao": padrao, "sistemas": [{"id": s["id"], "estruturas": plano[s["id"]]} for s in lista_sistemas]},
        compacto=True,
    )

    total = len(indice)
    total_elementos = sum(len(g) for g in estruturas.values())
    com_nome = total - fontes_nome["sem"] - fontes_nome["grupo"]
    relatorio = {
        "estruturas": total,
        "elementos": total_elementos,
        "conceitos_de_navegacao": len(conceitos),
        "sem_parte_de": sorted(sem_parte),
        "com_apelido": sum(1 for c in ids_estruturas if "ap" in termos.get(c, {})),
        "nomes_da_apm": len(nomes_apm),
        "por_sistema": {s["id"]: s["estruturas"] for s in lista_sistemas},
        "classificacao": dict(sorted(como_classificou.items())),
        "nome_pt": {
            "por_fonte_estruturas": dict(sorted(fontes_nome.items())),
            "por_fonte_elementos": dict(sorted(elementos_por_fonte.items())),
            "com_nome_proprio": com_nome,
            "com_nome_proprio_pct": round(100 * com_nome / total, 1),
            "so_nome_do_grupo": fontes_nome["grupo"],
            "so_ingles": fontes_nome["sem"],
        },
        "sem_sistema": sorted(sobras),
        "sem_nome_amostra": sorted(sem_nome)[:80],
        "sha256": {"indice.json": sha_indice, "termos-pt.json": sha_termos},
    }
    gravar_json(RAIZ / "relatorio-nomes.json", relatorio, compacto=False)

    com_texto = total - origem_texto["sem"]
    usados_por_idioma = Counter(chave.split(":")[0] for chave in artigos_usados)
    relatorio_textos = {
        "estruturas": total,
        "com_texto": com_texto,
        "com_texto_pct": round(100 * com_texto / total, 1),
        "por_origem": dict(sorted(origem_texto.items())),
        "por_sistema": {s["id"]: dict(sorted(texto_por_sistema[s["id"]].items())) for s in lista_sistemas},
        "conceitos_de_navegacao_com_texto": sum(1 for c in conceitos if c["id"] in texto_de),
        "artigos_usados": dict(sorted(usados_por_idioma.items())),
        "traducoes_pendentes": len(descricoes.pendentes),
        "textos_da_apm": len(textos_apm),
        "redirects_recusados": sorted(descricoes.redirects_recusados),
        "capturado_em": descricoes.capturado_em,
        "sem_texto": sorted(sem_texto, key=lambda e: (ordem[e["s"]], e["en"].lower(), numero_fma(e["id"]))),
        "sha256": {"descricoes-pt.json": sha_descricoes},
    }
    gravar_json(RAIZ / "relatorio-textos.json", relatorio_textos, compacto=False)

    print(f"estruturas: {total} ({total_elementos} elementos); conceitos de navegação: {len(conceitos)}")
    print("por sistema: " + ", ".join(f"{s['id']}={s['estruturas']}" for s in lista_sistemas))
    print(
        f"nome em português: {com_nome} ({relatorio['nome_pt']['com_nome_proprio_pct']}%) próprios, "
        f"{fontes_nome['grupo']} só do grupo, {fontes_nome['sem']} só em inglês"
    )
    print(
        f"texto descritivo: {com_texto} ({relatorio_textos['com_texto_pct']}%) — "
        + ", ".join(f"{k}={v}" for k, v in sorted(origem_texto.items()))
        + f"; artigos: {dict(sorted(usados_por_idioma.items()))}; traduções pendentes: {len(descricoes.pendentes)}"
    )
    print(f"sem sistema: {len(sobras)}; sem 'parte de': {len(sem_parte)}")
    return 0


# =========================================================================== corpo feminino (ADR-0031)
#
# Fonte: HuBMAP Human Reference Atlas, "3D Reference Organ Set for Female" (CC BY 4.0), feito a
# partir do Visible Human Female (NLM). É um corpo parcial: órgãos, mama, pelve, coluna e joelhos.


class ArvoreHra:
    """Árvore de nós do GLB do HuBMAP: nome, filhos e triângulos de cada nó."""

    def __init__(self, dados: dict) -> None:
        self.raiz: int = dados["raiz"]
        self.nomes: list[str] = [str(no["n"]) for no in dados["nos"]]
        self.filhos: list[list[int]] = [list(no.get("f", ())) for no in dados["nos"]]
        self.triangulos: list[int | None] = [no.get("t") for no in dados["nos"]]
        self.pai: list[int | None] = [None] * len(self.nomes)
        for indice, filhos in enumerate(self.filhos):
            for filho in filhos:
                self.pai[filho] = indice
        self.indice_de: dict[str, int] = {nome: indice for indice, nome in enumerate(self.nomes)}
        # Pré-ordem a partir da raiz: é a ordem estável de tudo o que depende da árvore.
        self.ordem: list[int] = []
        pilha = [self.raiz]
        while pilha:
            atual = pilha.pop()
            self.ordem.append(atual)
            pilha.extend(reversed(self.filhos[atual]))

    def acima(self, indice: int) -> Iterator[int]:
        """Ancestrais do nó, do pai até a raiz."""
        atual = self.pai[indice]
        while atual is not None:
            yield atual
            atual = self.pai[atual]

    def malhas(self) -> list[int]:
        return [indice for indice in self.ordem if self.triangulos[indice] is not None]


def ordem_id(identificador: str) -> tuple[int, int]:
    """Ordem estável de identificadores das duas ontologias: FMA antes de UBERON, por número."""
    if identificador.startswith("FMA"):
        return (0, int(identificador[3:]))
    return (1, int(identificador[6:]))


def id_do_crosswalk(bruto: str) -> str | None:
    """`FMA:57991` -> `FMA57991`; `UBERON:0002107` -> `UBERON0002107`; fora disso, None."""
    achado = ID_CROSSWALK.fullmatch(bruto.strip())
    if not achado:
        return None
    prefixo, numero = achado.groups()
    if prefixo == "UBERON":
        return prefixo + numero if len(numero) == 7 else None
    return prefixo + str(int(numero))


def ler_cabecalho_glb(caminho: Path) -> dict:
    """Bloco JSON de um GLB (glTF 2.0 binário), sem carregar a geometria."""
    tamanho = caminho.stat().st_size
    with caminho.open("rb") as arquivo:
        inicio = arquivo.read(20)
        if len(inicio) != 20:
            raise ErroPipeline(f"{caminho.name}: arquivo curto demais para ser um GLB.")
        magia, versao, total, tamanho_json, tipo = struct.unpack("<4sIII4s", inicio)
        if magia != b"glTF" or versao != 2 or total != tamanho or tipo != b"JSON":
            raise ErroPipeline(f"{caminho.name}: não é um GLB do glTF 2.0 íntegro.")
        if not 0 < tamanho_json <= TETO_CABECALHO_GLB or 20 + tamanho_json > tamanho:
            raise ErroPipeline(f"{caminho.name}: bloco JSON do GLB fora do tamanho aceito.")
        try:
            cabecalho = json.loads(arquivo.read(tamanho_json).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as erro:
            raise ErroPipeline(f"{caminho.name}: bloco JSON do GLB inválido.") from erro
    if not isinstance(cabecalho, dict):
        raise ErroPipeline(f"{caminho.name}: bloco JSON do GLB não é um objeto.")
    return cabecalho


def conferir_arvore(dados: object) -> dict:
    """A árvore é mesmo uma árvore de nós com nome único? Devolve-a no formato de `arvore.json`."""
    if not isinstance(dados, dict) or not isinstance(dados.get("nos"), list) or not isinstance(dados.get("raiz"), int):
        raise ErroPipeline("Árvore do GLB fora do formato.")
    nos = dados["nos"]
    if not 0 < len(nos) <= TETO_NOS_GLB or not 0 <= dados["raiz"] < len(nos):
        raise ErroPipeline("Árvore do GLB vazia, grande demais ou com raiz inválida.")
    nomes: set[str] = set()
    tem_pai: set[int] = set()
    for indice, no in enumerate(nos):
        if not isinstance(no, dict) or set(no) - {"n", "f", "t"}:
            raise ErroPipeline(f"Árvore do GLB: nó {indice} fora do formato.")
        nome, filhos, triangulos = no.get("n"), no.get("f", []), no.get("t")
        if not isinstance(nome, str) or not NOME_NO_GLB.fullmatch(nome) or nome in nomes:
            raise ErroPipeline(f"Árvore do GLB: nome de nó inválido ou repetido ({nome!r}).")
        nomes.add(nome)
        if not isinstance(filhos, list) or any(type(f) is not int or not 0 <= f < len(nos) or f == indice for f in filhos):
            raise ErroPipeline(f"Árvore do GLB: filhos inválidos em {nome}.")
        if any(f in tem_pai for f in filhos) or len(set(filhos)) != len(filhos):
            raise ErroPipeline(f"Árvore do GLB: nó com mais de um pai (abaixo de {nome}).")
        tem_pai.update(filhos)
        if triangulos is not None and (type(triangulos) is not int or triangulos < 0):
            raise ErroPipeline(f"Árvore do GLB: contagem de triângulos inválida em {nome}.")
    if dados["raiz"] in tem_pai:
        raise ErroPipeline("Árvore do GLB: a raiz tem pai.")
    alcancados = 0
    pilha = [dados["raiz"]]
    while pilha:
        alcancados += 1
        pilha.extend(nos[pilha.pop()].get("f", []))
        if alcancados > len(nos):
            raise ErroPipeline("Árvore do GLB: ciclo entre nós.")
    if alcancados != len(nos):
        raise ErroPipeline("Árvore do GLB: há nó fora da árvore da cena.")
    return {"raiz": dados["raiz"], "nos": nos}


def arvore_do_glb(cabecalho: dict) -> dict:
    """Árvore (nome, filhos, triângulos por nó com malha) tirada do bloco JSON do GLB."""
    try:
        if cabecalho.get("extensionsUsed") or cabecalho.get("extensionsRequired"):
            raise ErroPipeline("O GLB do HuBMAP usa extensão do glTF: o pipeline só lê o formato básico.")
        cenas, nos, malhas, acessores = cabecalho["scenes"], cabecalho["nodes"], cabecalho["meshes"], cabecalho["accessors"]
        if len(cenas) != 1 or len(cenas[0]["nodes"]) != 1:
            raise ErroPipeline("O GLB do HuBMAP não tem uma cena com uma raiz só.")
        saida: list[dict] = []
        usadas: set[int] = set()
        for no in nos:
            registro: dict[str, object] = {"n": no.get("name")}
            if no.get("children"):
                registro["f"] = list(no["children"])
            if "mesh" in no:
                if type(no["mesh"]) is not int or no["mesh"] in usadas:
                    raise ErroPipeline(f"GLB do HuBMAP: malha inválida ou usada por dois nós ({no.get('name')}).")
                usadas.add(no["mesh"])
                triangulos = 0
                for primitiva in malhas[no["mesh"]]["primitives"]:
                    if primitiva.get("mode", 4) != 4:
                        raise ErroPipeline(f"GLB do HuBMAP: primitiva que não é de triângulos ({no.get('name')}).")
                    acessor = acessores[primitiva["indices"] if "indices" in primitiva else primitiva["attributes"]["POSITION"]]
                    if type(acessor["count"]) is not int or acessor["count"] % 3:
                        raise ErroPipeline(f"GLB do HuBMAP: contagem de índices inválida ({no.get('name')}).")
                    triangulos += acessor["count"] // 3
                registro["t"] = triangulos
            saida.append(registro)
        return conferir_arvore({"raiz": cenas[0]["nodes"][0], "nos": saida})
    except (KeyError, TypeError, IndexError) as erro:
        raise ErroPipeline(f"GLB do HuBMAP fora do formato esperado ({type(erro).__name__}: {erro}).") from erro


def gravar_arvore_hra(descricao: dict, glb: Path) -> None:
    """Grava `fontes/hra/arvore.json` a partir do GLB conferido e refaz a linha dele em SHA256SUMS."""
    arvore = arvore_do_glb(ler_cabecalho_glb(glb))
    resumo = gravar_json(HRA / "arvore.json", {"glb_sha256": descricao["sha256"], **arvore}, compacto=True)
    lista = FONTES / "SHA256SUMS"
    atuais: dict[str, str] = {}
    for linha in lista.read_text(encoding="utf-8").splitlines():
        partes = linha.split(maxsplit=1)
        if len(partes) == 2:
            atuais[partes[1].strip().lstrip("*")] = partes[0]
    atuais["hra/arvore.json"] = resumo
    lista.write_text("".join(f"{atuais[r]}  {r}\n" for r in sorted(atuais)), encoding="utf-8")
    print(f"fontes/hra/arvore.json gravado: {len(arvore['nos'])} nós (sha256 {resumo})")


def ler_arvore_hra(descricao: dict, glb: Path | None) -> ArvoreHra:
    """Árvore versionada do GLB; com o GLB em mãos, confere que é mesmo a dele."""
    caminho = HRA / "arvore.json"
    if not caminho.is_file():
        raise ErroPipeline("fontes/hra/arvore.json não existe: rode com --gravar-arvore (docs/ATLAS.md).")
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    if not isinstance(dados, dict) or dados.get("glb_sha256") != descricao["sha256"]:
        raise ErroPipeline("fontes/hra/arvore.json é de outro GLB: rode com --gravar-arvore e revise o que mudou.")
    arvore = conferir_arvore(dados)
    if glb is not None and arvore_do_glb(ler_cabecalho_glb(glb)) != arvore:
        raise ErroPipeline("fontes/hra/arvore.json não é a árvore do GLB baixado: rode com --gravar-arvore.")
    return ArvoreHra(arvore)


def ler_crosswalk(nomes_da_arvore: set[str]) -> tuple[dict[str, tuple[str, str]], list[str]]:
    """(nó -> (identificador, rótulo em inglês), linhas que ficaram de fora com o motivo)."""
    mapa: dict[str, tuple[str, str]] = {}
    fora: list[str] = []
    vistos: set[str] = set()
    with (HRA / "crosswalk.csv").open(encoding="utf-8-sig", newline="") as arquivo:
        leitor = csv.DictReader(arquivo)
        if leitor.fieldnames != ["node_name", "OntologyID", "label"]:
            raise ErroPipeline(f"crosswalk.csv: colunas inesperadas {leitor.fieldnames}.")
        for linha in leitor:
            no, bruto, rotulo = (linha["node_name"] or "").strip(), (linha["OntologyID"] or "").strip(), sanear(linha["label"] or "")
            if not NOME_NO_GLB.fullmatch(no) or no in vistos:
                raise ErroPipeline(f"crosswalk.csv: nome de nó inválido ou repetido ({no!r}).")
            vistos.add(no)
            if not bruto and not rotulo:
                fora.append(f"{no}: sem identificador na fonte")
                continue
            identificador = id_do_crosswalk(bruto)
            if identificador is None or not rotulo:
                raise ErroPipeline(f"crosswalk.csv: identificador ou rótulo inválido em {no} ({bruto!r}).")
            if no not in nomes_da_arvore:
                fora.append(f"{no}: não é nó do GLB")
                continue
            mapa[no] = (identificador, rotulo)
    if not mapa:
        raise ErroPipeline("crosswalk.csv sem nenhuma linha útil.")
    return mapa, fora


def ler_correcoes_hra(crosswalk: dict[str, tuple[str, str]], nomes_da_arvore: set[str]) -> dict[str, tuple[str, str] | None]:
    """Correções da APM ao crosswalk: nó -> (identificador, rótulo) novo, ou None para tirar o identificador."""
    caminho = CONTEUDO / "correcoes-hra.json"
    if not caminho.is_file():
        return {}
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    correcoes: dict[str, tuple[str, str] | None] = {}
    for no, entrada in dados.get("nos", {}).items():
        if no not in nomes_da_arvore or not isinstance(entrada, dict) or not sanear(str(entrada.get("motivo") or "")):
            raise ErroPipeline(f"correcoes-hra.json: nó desconhecido ou correção sem motivo ({no!r}).")
        novo: tuple[str, str] | None = None
        if entrada.get("id") is not None:
            identificador, rotulo = str(entrada["id"]), sanear(str(entrada.get("en") or ""))
            if not ID_NO.fullmatch(identificador) or not rotulo:
                raise ErroPipeline(f"correcoes-hra.json: identificador ou rótulo inválido em {no}.")
            novo = (identificador, rotulo)
        if crosswalk.get(no) == novo:
            raise ErroPipeline(f"correcoes-hra.json: a correção de {no} não muda nada; remova-a.")
        correcoes[no] = novo
    return correcoes


def carregar_sistemas_fem(arvore: ArvoreHra) -> tuple[list[dict[str, str]], dict[int, str], dict[int, str], list[str]]:
    """(sistemas na ordem do arquivo, nó -> sistema, nó fora do corpo -> motivo, sistemas ligados ao abrir)."""
    dados = json.loads((RAIZ / "sistemas-feminino.json").read_text(encoding="utf-8"))
    sistemas: list[dict[str, str]] = []
    do_no: dict[int, str] = {}
    fora: dict[int, str] = {}

    def indice(nome: object) -> int:
        if not isinstance(nome, str) or nome not in arvore.indice_de:
            raise ErroPipeline(f"sistemas-feminino.json: {nome!r} não é nó do GLB.")
        achado = arvore.indice_de[nome]
        if achado in do_no or achado in fora:
            raise ErroPipeline(f"sistemas-feminino.json: {nome} aparece duas vezes.")
        return achado

    for item in dados["fora"]:
        motivo = sanear(str(item.get("motivo") or ""))
        if not motivo:
            raise ErroPipeline("sistemas-feminino.json: nó fora do corpo sem motivo.")
        fora[indice(item.get("no"))] = motivo
    for item in dados["sistemas"]:
        if not re.fullmatch(r"[a-z]{3,16}", str(item.get("id"))) or any(s["id"] == item["id"] for s in sistemas):
            raise ErroPipeline(f"sistemas-feminino.json: id inválido ou repetido {item.get('id')!r}.")
        if not sanear(str(item.get("nome") or "")) or not item.get("nos"):
            raise ErroPipeline(f"sistemas-feminino.json: {item['id']} sem nome ou sem nós.")
        sistemas.append({"id": item["id"], "nome": sanear(str(item["nome"]))})
        for nome in item["nos"]:
            do_no[indice(nome)] = item["id"]
    padrao = [str(s) for s in dados.get("padrao", [])]
    conhecidos = {s["id"] for s in sistemas}
    if not padrao or len(set(padrao)) != len(padrao) or any(s not in conhecidos for s in padrao):
        raise ErroPipeline("sistemas-feminino.json: 'padrao' vazio, repetido ou com sistema desconhecido.")
    return sistemas, do_no, fora, padrao


class RotulosFem:
    """O que o Wikidata sabe de cada identificador do corpo feminino (`wikidata/rotulos-fem.csv`, CC0)."""

    def __init__(self) -> None:
        self.fmas: dict[str, set[str]] = defaultdict(set)  # id -> identificadores FMA do mesmo item
        self.ta2s: dict[str, set[str]] = defaultdict(set)  # id -> ids TA2 do mesmo item
        self.pt: dict[str, str] = {}
        self.en: dict[str, set[str]] = defaultdict(set)
        with (FONTES / "wikidata" / "rotulos-fem.csv").open(encoding="utf-8", newline="") as arquivo:
            leitor = csv.DictReader(arquivo)
            if leitor.fieldnames != ["id", "item", "fma", "ta2", "en", "pt", "ptbr"]:
                raise ErroPipeline(f"rotulos-fem.csv: colunas inesperadas {leitor.fieldnames}.")
            for linha in leitor:
                identificador = id_da_linha(linha)
                if identificador is None:
                    continue
                fma, ta2, ingles = (linha["fma"] or "").strip(), (linha["ta2"] or "").strip(), sanear(linha["en"] or "")
                if fma.isdigit():
                    self.fmas[identificador].add("FMA" + fma)
                if ta2:
                    self.ta2s[identificador].add(ta2)
                if ingles:
                    self.en[identificador].add(ingles)
                rotulo = sanear(linha["ptbr"] or "") or sanear(linha["pt"] or "")
                if rotulo:
                    self.pt.setdefault(identificador, rotulo)


class Substituicao(NamedTuple):
    """Troca de um nome automático errado (`conteudo/nomes-en-pt.json`, seção `substituicoes`)."""

    en: str  # rótulo em inglês normalizado, como a fonte o dá
    pt: str
    no_lugar_de: str  # nome automático que sai; se a fonte passar a dar outro, o pipeline para
    mantem_termo: bool  # a correspondência com o termo está certa e só o português é ruim


def ler_nomes_traduzidos() -> tuple[dict[str, tuple[str, str]], dict[str, Substituicao]]:
    """(traduções, substituições) de `conteudo/nomes-en-pt.json`, por identificador.

    `nomes`: tradução do rótulo em inglês de quem não tem português em nenhuma fonte.
    `substituicoes`: nome automático errado (outra língua, grafia, estrutura trocada) dando lugar à
    tradução do rótulo em inglês. `correspondencia` diz se o termo achado é o da estrutura
    ("certa": o latim, os apelidos e o texto continuam valendo) ou de outra ("errada": saem).
    """
    caminho = CONTEUDO / "nomes-en-pt.json"
    if not caminho.is_file():
        return {}, {}
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    if not isinstance(dados, dict):
        raise ErroPipeline("nomes-en-pt.json: formato inesperado.")

    def par(secao: str, identificador: object, entrada: object) -> tuple[str, str, dict]:
        if not ID_NO.fullmatch(str(identificador)) or not isinstance(entrada, dict):
            raise ErroPipeline(f"nomes-en-pt.json: entrada inválida em '{secao}' ({identificador!r}).")
        ingles, portugues = normalizar(str(entrada.get("en") or "")), titulo(str(entrada.get("pt") or ""))
        if not ingles or not portugues:
            raise ErroPipeline(f"nomes-en-pt.json: {identificador} sem o rótulo em inglês ou sem a tradução.")
        return ingles, portugues, entrada

    nomes: dict[str, tuple[str, str]] = {}
    for identificador, entrada in (dados.get("nomes") or {}).items():
        ingles, portugues, _ = par("nomes", identificador, entrada)
        nomes[str(identificador)] = (ingles, portugues)
    substituicoes: dict[str, Substituicao] = {}
    for identificador, entrada in (dados.get("substituicoes") or {}).items():
        ingles, portugues, bruta = par("substituicoes", identificador, entrada)
        no_lugar_de = sanear(str(bruta.get("no_lugar_de") or ""))
        correspondencia = bruta.get("correspondencia")
        if not no_lugar_de or correspondencia not in ("certa", "errada") or not sanear(str(bruta.get("motivo") or "")):
            raise ErroPipeline(
                f"nomes-en-pt.json: a substituição de {identificador} precisa de 'no_lugar_de', 'motivo' e "
                "'correspondencia' (\"certa\" ou \"errada\")."
            )
        if identificador in nomes:
            raise ErroPipeline(f"nomes-en-pt.json: {identificador} está em 'nomes' e em 'substituicoes'.")
        if no_lugar_de == portugues:
            raise ErroPipeline(f"nomes-en-pt.json: a substituição de {identificador} não muda nada; remova-a.")
        substituicoes[str(identificador)] = Substituicao(ingles, portugues, no_lugar_de, correspondencia == "certa")
    return nomes, substituicoes


def fma_por_nome_no_masculino() -> dict[str, str]:
    """Nome em inglês normalizado -> conceito FMA do BodyParts3D (menor id): acha o conceito sem lado."""
    achados: dict[str, str] = {}
    base = FONTES / "bodyparts3d"
    for arquivo in ("isa_parts_list_e.txt", "partof_parts_list_e.txt"):
        for linha in ler_tsv(base / arquivo, ("concept id", "en")):
            chave = normalizar(linha["en"])
            if chave and ID_CONCEITO.fullmatch(linha["concept id"]):
                if chave not in achados or numero_fma(linha["concept id"]) < numero_fma(achados[chave]):
                    achados[chave] = linha["concept id"]
    return achados


def baixar_glb_hra(descricao: dict) -> Path:
    """GLB do corpo feminino (375 MB, fora do git), só do repositório de objetos do HuBMAP."""
    return baixar_fonte(descricao, "hra", PREFIXO_HRA, TETO_GLB, "o GLB do HuBMAP")


def executar_feminino(saida: Path, com_malhas: bool, traducao_pendente: bool) -> int:
    descricao = json.loads((FONTES / "malhas-fem.json").read_text(encoding="utf-8"))
    glb = baixar_glb_hra(descricao) if com_malhas else None
    fontes = conferir_fontes()
    arvore = ler_arvore_hra(descricao, glb)
    nomes_da_arvore = set(arvore.nomes)

    # ---- identificador de cada nó: o do crosswalk, com as correções da APM por cima
    crosswalk, linhas_fora = ler_crosswalk(nomes_da_arvore)
    correcoes = ler_correcoes_hra(crosswalk, nomes_da_arvore)
    do_no: dict[int, tuple[str, str]] = {arvore.indice_de[no]: par for no, par in crosswalk.items()}
    for no, novo in correcoes.items():
        if novo is None:
            do_no.pop(arvore.indice_de[no], None)
        else:
            do_no[arvore.indice_de[no]] = novo

    # ---- sistema de cada malha: o do nó listado mais próximo, subindo a árvore
    sistemas, sistema_do_no, fora_do_no, padrao = carregar_sistemas_fem(arvore)
    ordem_sistema = {s["id"]: posicao for posicao, s in enumerate(sistemas)}

    def situar(indice: int) -> tuple[str | None, int]:
        """(sistema, nó que decidiu); sistema None = fora do corpo."""
        for no in (indice, *arvore.acima(indice)):
            if no in fora_do_no:
                return None, no
            if no in sistema_do_no:
                return sistema_do_no[no], no
        raise ErroPipeline(f"{arvore.nomes[indice]}: nenhum nó acima dele está em sistemas-feminino.json.")

    # ---- estruturas: uma por identificador; malha sem identificador herda o do nó acima
    topo = {arvore.raiz, *arvore.filhos[arvore.raiz]}
    pecas: dict[str, list[int]] = defaultdict(list)
    sistema_da_malha: dict[int, str] = {}
    fora_do_corpo: dict[int, list[int]] = defaultdict(list)
    herdadas: list[dict[str, str]] = []
    descartadas: list[dict[str, str]] = []
    for indice in arvore.malhas():
        sistema, decidiu = situar(indice)
        if sistema is None:
            fora_do_corpo[decidiu].append(indice)
            continue
        if indice in do_no:
            identificador = do_no[indice][0]
        else:
            # Os nós de topo são os sistemas da fonte ("sistema digestório"): amplos demais para dar nome a uma peça.
            achado = next((do_no[a][0] for a in arvore.acima(indice) if a not in topo and a in do_no), None)
            if achado is None:
                descartadas.append({"no": arvore.nomes[indice], "motivo": "sem identificador próprio nem em nó acima"})
                continue
            identificador = achado
            herdadas.append({"no": arvore.nomes[indice], "de": identificador})
        pecas[identificador].append(indice)
        sistema_da_malha[indice] = sistema
    if not pecas:
        raise ErroPipeline("Nenhuma estrutura no corpo feminino.")

    rotulos_do_id: dict[str, Counter[str]] = defaultdict(Counter)
    primeiro_no: dict[str, int] = {}
    for indice in arvore.ordem:
        if indice in do_no:
            rotulos_do_id[do_no[indice][0]][titulo(do_no[indice][1])] += 1
            primeiro_no.setdefault(do_no[indice][0], indice)

    def rotulo_en(identificador: str) -> str:
        """Rótulo em inglês mais usado para o identificador (empate: ordem alfabética)."""
        return min(rotulos_do_id[identificador].items(), key=lambda par: (-par[1], par[0].lower(), par[0]))[0]

    sistema_de: dict[str, str] = {}
    em_varios_sistemas: list[dict[str, object]] = []
    for identificador, nos in pecas.items():
        peso: Counter[str] = Counter()
        for indice in nos:
            peso[sistema_da_malha[indice]] += (arvore.triangulos[indice] or 0) + 1
        sistema_de[identificador] = min(peso, key=lambda s: (-peso[s], ordem_sistema[s]))
        if len(peso) > 1:
            em_varios_sistemas.append({"id": identificador, "en": rotulo_en(identificador), "ficou_em": sistema_de[identificador],
                                       "sistemas": sorted(peso, key=lambda s: ordem_sistema[s])})

    # ---- "parte de": o nó identificado mais próximo acima, na árvore do GLB
    def acima_identificado(indice: int, proprio: str) -> str | None:
        for no in arvore.acima(indice):
            if no != arvore.raiz and no in do_no and do_no[no][0] != proprio:
                return do_no[no][0]
        return None

    parte: dict[str, str] = {}
    for identificador, nos in pecas.items():
        votos = Counter(acima for indice in nos if (acima := acima_identificado(indice, identificador)))
        if votos:
            parte[identificador] = min(votos, key=lambda c: (-votos[c], ordem_id(c)))
    grupos: list[str] = []  # conceitos sem malha própria, na ordem em que entram
    fila = [c for c in parte.values() if c not in pecas]
    while fila:
        conceito = fila.pop()
        if conceito in grupos:
            continue
        grupos.append(conceito)
        acima = acima_identificado(primeiro_no[conceito], conceito)
        if acima:
            parte[conceito] = acima
            if acima not in pecas:
                fila.append(acima)
    for inicio in parte:
        vistos = {inicio}
        atual = parte.get(inicio)
        while atual:
            if atual in vistos:
                raise ErroPipeline(f"'parte de' em ciclo a partir de {inicio} ({rotulo_en(inicio)}): corrija em correcoes-hra.json.")
            vistos.add(atual)
            atual = parte.get(atual)
    grupos.sort(key=ordem_id)
    conhecidos = set(pecas) | set(grupos)
    en_de = {c: rotulo_en(c) for c in conhecidos}
    # Raiz comum, a mesma do masculino ("corpo humano"): o que não tem grupo identificado acima fica
    # pendurado nela. A página tira a raiz da trilha "Parte de" (ela contém tudo); sem uma raiz
    # comum, tiraria o último grupo de cada trilha, que é justamente o que situa a estrutura.
    no_topo = sorted((c for c in conhecidos if c not in parte), key=ordem_id)
    if RAIZ_CORPO in conhecidos:
        raise ErroPipeline(f"{RAIZ_CORPO} (corpo humano) já é nó do conjunto: reveja a raiz comum do corpo feminino.")
    for conceito in no_topo:
        parte[conceito] = RAIZ_CORPO
    grupos.append(RAIZ_CORPO)
    conhecidos.add(RAIZ_CORPO)
    en_de[RAIZ_CORPO] = RAIZ_CORPO_EN

    # ---- nomes em português
    terminologia = Terminologia()
    rotulos = RotulosFem()
    traduzidos, substituicoes = ler_nomes_traduzidos()
    traducoes_usadas: set[str] = set()
    sem_correspondencia: set[str] = set()  # o termo que as fontes acham é de outra estrutura
    nomes_substituidos: list[dict[str, str]] = []
    fma_por_nome = fma_por_nome_no_masculino()
    por_rotulo: dict[str, str] = {}
    for conceito in sorted(conhecidos, key=ordem_id):
        por_rotulo.setdefault(normalizar(en_de[conceito]), conceito)

    def com_portugues(ta2: str) -> bool:
        return ta2 in terminologia.termos and bool(terminologia.termos[ta2][2])

    def termo_automatico(identificador: str) -> tuple[dict[str, object] | None, str | None]:
        """(entrada de `termos`, id TA2 usado), só das fontes. Ordem: terminologia, Wikidata, conceito sem lado."""
        ingles = en_de[identificador]
        fmas = ([identificador] if identificador.startswith("FMA") else []) + sorted(rotulos.fmas.get(identificador, ()), key=numero_fma)
        diretos = sorted(t for t in rotulos.ta2s.get(identificador, ()) if com_portugues(t))
        achado: tuple[str, str] | None
        if diretos:
            formas = set(Terminologia.variantes(ingles))
            exatos = [t for t in diretos if normalizar(terminologia.termos[t][0]) in formas]
            achado = ("ponte", (exatos or diretos)[0])
        else:
            com_ponte = next((c for c in fmas if any(com_portugues(t) for t in terminologia.ponte.get(c, ()))), None)
            achado = terminologia.achar(com_ponte or identificador, ingles)
        if achado:
            fonte, ta2 = achado
            _, latim, portugues = terminologia.termos[ta2]
            return {"pt": titulo(portugues), "la": titulo(latim), "f": fonte, "ta2": ta2}, ta2
        rotulo = rotulos.pt.get(identificador) or next((terminologia.wd_portugues[c] for c in fmas if c in terminologia.wd_portugues), None)
        if rotulo:
            return {"pt": titulo(rotulo), "f": "wikidata"}, None
        if LADO.search(ingles):
            base = sem_lado(ingles)
            for outro in (por_rotulo.get(base), fma_por_nome.get(base)):
                rotulo = (rotulos.pt.get(outro) or terminologia.wd_portugues.get(outro)) if outro and outro != identificador else None
                if rotulo:
                    return {"pt": titulo(rotulo), "f": "wikidata"}, None
        return None, None

    def termo_de(identificador: str) -> tuple[dict[str, object] | None, str | None]:
        """Nome das fontes, com a tradução versionada por cima: substituição de nome errado ou nome que falta."""
        ingles = normalizar(en_de[identificador])
        termo, ta2 = termo_automatico(identificador)
        troca = substituicoes.get(identificador)
        if troca:
            atual = str(termo["pt"]) if termo else ""
            if troca.en != ingles or troca.no_lugar_de != atual:
                raise ErroPipeline(
                    f"nomes-en-pt.json: a substituição de {identificador} foi escrita para "
                    f"\"{troca.en}\" com o nome \"{troca.no_lugar_de}\", mas a fonte agora dá "
                    f"\"{ingles}\" com o nome \"{atual}\". Reveja ou remova a substituição."
                )
            traducoes_usadas.add(identificador)
            nomes_substituidos.append({"id": identificador, "en": en_de[identificador], "de": atual, "para": troca.pt,
                                       "fonte": str(termo["f"]) if termo else ""})
            novo: dict[str, object] = {"pt": troca.pt, "f": "traducao"}
            if not troca.mantem_termo:
                sem_correspondencia.add(identificador)
                return novo, None
            if termo and "la" in termo:
                novo.update(la=termo["la"], ta2=termo["ta2"])
            return novo, ta2
        traducao = traduzidos.get(identificador)
        if termo:
            if traducao:
                raise ErroPipeline(
                    f"nomes-en-pt.json: {identificador} ({en_de[identificador]}) já tem nome em português nas fontes "
                    f"(\"{termo['pt']}\"); remova a tradução ou passe-a para 'substituicoes'."
                )
            return termo, ta2
        if traducao:
            if traducao[0] != ingles:
                raise ErroPipeline(
                    f"nomes-en-pt.json: a tradução de {identificador} foi escrita para \"{traducao[0]}\", "
                    f"mas a fonte agora dá \"{ingles}\". Reveja a tradução."
                )
            traducoes_usadas.add(identificador)
            return {"pt": traducao[1], "f": "traducao"}, None
        return None, None

    apelidos = ler_apelidos(("", "-fem"))
    descricoes = Descricoes(("", "-fem"))
    termos: dict[str, dict[str, object]] = {}
    mesmos_de: dict[str, list[str]] = {}
    fontes_nome: Counter[str] = Counter()
    nome_por_sistema: dict[str, Counter[str]] = defaultdict(Counter)
    pendentes_nome: dict[str, dict[str, object]] = {}
    texto_proprio: dict[str, str] = {}
    for conceito in sorted(conhecidos, key=ordem_id):
        termo, ta2 = termo_de(conceito)
        # Outros identificadores do mesmo conceito: FMA do mesmo item do Wikidata e FMA do mesmo termo
        # da TA2 (que, para "Left ovary", é o do conceito sem lado, "ovary"). Valem para apelido e texto.
        mesmos = sorted((set(rotulos.fmas.get(conceito, ())) | set(terminologia.por_ta2.get(ta2 or "", ()))) - {conceito}, key=numero_fma)
        # Correspondência errada nas fontes: apelido e texto seriam os da outra estrutura.
        proprias = () if conceito in sem_correspondencia else (conceito, *mesmos)
        mesmos_de[conceito] = list(proprias[1:])
        if termo:
            termos[conceito] = termo
        fonte = str(termo["f"]) if termo else "sem"
        if conceito in pecas:
            fontes_nome[fonte] += 1
            nome_por_sistema[sistema_de[conceito]][fonte] += 1
        if termo is None:
            pendentes_nome[conceito] = {
                "en": en_de[conceito],
                "sistema": sistema_de.get(conceito, "(grupo)"),
                "parte_de": en_de.get(parte.get(conceito, ""), ""),
                "nos": [arvore.nomes[i] for i in pecas.get(conceito, [primeiro_no[conceito]] if conceito in primeiro_no else [])][:6],
            }
        vistos = {normalizar(str(termo["pt"])) if termo else "", normalizar(en_de[conceito])}
        proprios: list[str] = []
        for origem_apelido in proprias:
            for apelido in apelidos.get(origem_apelido, ()):
                if normalizar(apelido) not in vistos:
                    vistos.add(normalizar(apelido))
                    proprios.append(apelido)
        if proprios:
            termos.setdefault(conceito, {})["ap"] = proprios[:TETO_APELIDOS]
        for candidato in proprias:
            chave = descricoes.de(candidato)
            if chave:
                texto_proprio[conceito] = chave
                break

    sobrando = sorted((set(traduzidos) | set(substituicoes)) - traducoes_usadas, key=ordem_id)
    if sobrando:
        raise ErroPipeline(
            "nomes-en-pt.json: entradas de identificadores que não estão no corpo feminino: "
            + ", ".join(sobrando[:8]) + ("…" if len(sobrando) > 8 else "") + ". Remova-as."
        )

    if pendentes_nome:
        gravar_json(CACHE / "nomes-pendentes-fem.json",
                    {"pendentes": {c: pendentes_nome[c] for c in sorted(pendentes_nome, key=ordem_id)}}, compacto=False)
        if not traducao_pendente:
            raise ErroPipeline(
                f"{len(pendentes_nome)} nomes do corpo feminino sem português em nenhuma fonte e sem tradução em "
                "conteudo/nomes-en-pt.json (lista em .cache/nomes-pendentes-fem.json). Traduza ou rode com --traducao-pendente."
            )

    # ---- índice, texto por estrutura (próprio ou do grupo logo acima) e plano de malhas
    indice: list[dict[str, object]] = []
    plano: dict[str, list[dict[str, object]]] = defaultdict(list)
    por_sistema: Counter[str] = Counter()
    pecas_por_sistema: Counter[str] = Counter()
    triangulos_por_sistema: Counter[str] = Counter()
    texto_de: dict[str, dict[str, str]] = {}
    origem_texto: Counter[str] = Counter()
    texto_por_sistema: dict[str, Counter[str]] = defaultdict(Counter)
    sem_texto: list[dict[str, str]] = []
    # Sem grupo identificado acima na fonte: ficam direto na raiz comum.
    sem_parte: list[str] = [en_de[c] for c in no_topo if c in pecas]
    varias_pecas: list[dict[str, object]] = []
    for conceito in sorted(pecas, key=ordem_id):
        sistema = sistema_de[conceito]
        ingles = en_de[conceito]
        entrada: dict[str, object] = {"id": conceito, "s": sistema, "en": ingles, "p": parte[conceito]}
        indice.append(entrada)
        nos = pecas[conceito]
        plano[sistema].append({"id": conceito, "nos": [[i, arvore.nomes[i]] for i in nos]})
        por_sistema[sistema] += 1
        pecas_por_sistema[sistema] += len(nos)
        triangulos_por_sistema[sistema] += sum(arvore.triangulos[i] or 0 for i in nos)
        if len(nos) > 1:
            varias_pecas.append({"id": conceito, "en": ingles, "pecas": [arvore.nomes[i] for i in nos]})

        if conceito in texto_proprio:
            texto_de[conceito] = {"a": texto_proprio[conceito]}
        else:
            # Sem artigo próprio: vale o do grupo que a contém (até dois níveis), marcado como sendo "sobre" o grupo.
            grupo = parte.get(conceito)
            for _ in range(NIVEIS_GRUPO):
                # A raiz ("corpo humano") contém tudo: o texto dela não descreve estrutura nenhuma.
                if grupo is None or grupo == RAIZ_CORPO:
                    break
                if grupo in texto_proprio:
                    texto_de[conceito] = {"a": texto_proprio[grupo], "de": grupo}
                    break
                grupo = parte.get(grupo)
        if conceito in texto_de:
            rotulo = ("grupo-" if "de" in texto_de[conceito] else "") + texto_de[conceito]["a"].split(":")[0]
        else:
            rotulo = "sem"
            sem_texto.append({"id": conceito, "en": ingles, "s": sistema})
        origem_texto[rotulo] += 1
        texto_por_sistema[sistema][rotulo] += 1

    conceitos: list[dict[str, object]] = []
    for conceito in grupos:
        registro: dict[str, object] = {"id": conceito, "en": en_de[conceito]}
        if conceito in parte:
            registro["p"] = parte[conceito]
        conceitos.append(registro)
        if conceito in texto_proprio:
            texto_de[conceito] = {"a": texto_proprio[conceito]}

    # ---- camada da APM: prevalece sobre nome e texto de fonte aberta
    nomes_apm, textos_apm = ler_camada_apm(conhecidos, "feminino")
    for conceito, nome_apm in nomes_apm.items():
        anterior = termos.get(conceito, {})
        termos[conceito] = {**nome_apm, **({"ap": anterior["ap"]} if "ap" in anterior else {})}
    for conceito in textos_apm:
        texto_de[conceito] = {"apm": "1"}

    # ---- lado: só quando o rótulo em inglês o traz e o nome em português (já com a camada da APM) não
    # o diz. Vale para estrutura e para grupo ("Left kidney" -> "Rim", do lado esquerdo).
    for no_do_indice in (*indice, *conceitos):
        lado = lado_de(str(no_do_indice["en"]))
        portugues = normalizar(str(termos.get(str(no_do_indice["id"]), {}).get("pt", "")))
        if lado and portugues and not MENCIONA_LADO.search(portugues):
            no_do_indice["l"] = lado

    if descricoes.pendentes:
        gravar_json(
            CACHE / "traducoes-pendentes-fem.json",
            {"pendentes": dict(sorted(descricoes.pendentes.items(), key=lambda par: int(par[0])))},
            compacto=False,
        )
        if not traducao_pendente:
            raise ErroPipeline(
                f"{len(descricoes.pendentes)} artigos em inglês sem tradução em conteudo/traducoes-en-pt.json "
                "(lista em .cache/traducoes-pendentes-fem.json). Traduza ou rode com --traducao-pendente."
            )

    indice.sort(key=lambda e: (ordem_sistema[str(e["s"])], str(e["en"]).lower(), ordem_id(str(e["id"]))))
    lista_sistemas = [{"id": s["id"], "nome": s["nome"], "estruturas": por_sistema[s["id"]]} for s in sistemas if por_sistema[s["id"]]]
    ativos = {s["id"] for s in lista_sistemas}
    if any(s not in ativos for s in padrao):
        raise ErroPipeline("sistemas-feminino.json: 'padrao' cita sistema que ficou sem estrutura.")

    origem = {
        "hra": {
            "versao": descricao["versao"],
            "doi": descricao["doi"],
            "glb_sha256": descricao["sha256"],
            "crosswalk_sha256": fontes["hra/crosswalk.csv"],
        },
        "zanatomy_commit": (FONTES / "zanatomy" / "COMMIT").read_text(encoding="ascii").strip(),
        "ta2_csv_sha256": fontes["zanatomy/TA2.csv"],
    }
    conferir_creditos("indice-fem.json", ["CC BY 4.0", ATRIBUICAO_HRA], TETO_CREDITO_NOMES)
    sha_indice = gravar_json(
        saida / "indice-fem.json",
        {
            "versao": 2,
            "licenca": "CC BY 4.0",
            "atribuicao": ATRIBUICAO_HRA,
            "origem": origem,
            "sistemas": lista_sistemas,
            "estruturas": indice,
            "conceitos": conceitos,
        },
        compacto=True,
    )
    atribuicao_termos = [
        "Z-Anatomy (tabela de termos TA2, tradução para o português de Ana Teresa Bigio) — CC BY-SA 4.0",
        "Wikidata (identificadores FMA, UBERON e TA2, rótulos e apelidos) — CC0",
    ]
    if fontes_nome["traducao"] or any(termos.get(c, {}).get("f") == "traducao" for c in grupos):
        atribuicao_termos.append("Associação Paulista de Medicina (nomes traduzidos do inglês, em revisão) — CC BY-SA 4.0")
    if nomes_apm:
        atribuicao_termos.append("Associação Paulista de Medicina (nomes revistos) — CC BY-SA 4.0")
    alteracoes_termos = (
        "Termos associados às estruturas do conjunto do HuBMAP; lateralidade separada; texto normalizado; "
        "nomes sem português traduzidos do inglês."
    )
    conferir_creditos("termos-pt-fem.json", ["CC BY-SA 4.0", *atribuicao_termos, alteracoes_termos], TETO_CREDITO_NOMES)
    sha_termos = gravar_json(
        saida / "termos-pt-fem.json",
        {
            "versao": 2,
            "licenca": "CC BY-SA 4.0",
            "url_licenca": URL_BY_SA,
            "atribuicao": atribuicao_termos,
            "alteracoes": alteracoes_termos,
            "origem": origem,
            "termos": {c: termos[c] for c in sorted(termos, key=ordem_id)},
        },
        compacto=True,
    )
    artigos_usados = {str(v["a"]) for v in texto_de.values() if "a" in v}
    atribuicao_textos = [
        "Wikipédia em português (introdução dos artigos indicados em cada texto) — CC BY-SA 4.0",
        "Wikipédia em inglês (introdução dos artigos indicados, traduzida automaticamente para o português) — CC BY-SA 4.0",
    ]
    if textos_apm:
        atribuicao_textos.append("Associação Paulista de Medicina (textos revistos) — CC BY-SA 4.0")
    alteracoes_textos = (
        "Só a introdução de cada artigo, cortada em fim de frase e limpa de marcação; os artigos em inglês "
        "foram traduzidos automaticamente para o português, sem revisão; texto associado às estruturas do conjunto do HuBMAP."
    )
    conferir_creditos("descricoes-pt-fem.json", ["CC BY-SA 4.0", *atribuicao_textos], TETO_CREDITO_TEXTOS)
    conferir_creditos("descricoes-pt-fem.json", [alteracoes_textos], 2 * TETO_CREDITO_TEXTOS)
    sha_descricoes = gravar_json(
        saida / "descricoes-pt-fem.json",
        {
            "versao": 1,
            "licenca": "CC BY-SA 4.0",
            "url_licenca": URL_BY_SA,
            "atribuicao": atribuicao_textos,
            "alteracoes": alteracoes_textos,
            "capturado_em": descricoes.capturado_em,
            "artigos": {chave: descricoes.usados[chave] for chave in sorted(artigos_usados)},
            "conceitos": {c: texto_de[c] for c in sorted(texto_de, key=ordem_id) if "a" in texto_de[c]},
            "apm": {c: {"t": textos_apm[c]} for c in sorted(textos_apm, key=ordem_id)},
        },
        compacto=True,
    )
    gravar_json(
        CACHE / "plano-fem.json",
        {
            "glb": {"arquivo": descricao["arquivo"], "sha256": descricao["sha256"], "bytes": descricao["bytes"]},
            "padrao": padrao,
            "sistemas": [{"id": s["id"], "estruturas": plano[s["id"]]} for s in lista_sistemas],
        },
        compacto=True,
    )

    # ---- relatório: é a fila de trabalho da área científica e o registro do que ficou de fora
    total = len(indice)
    malhas = arvore.malhas()
    com_nome = total - fontes_nome["sem"]
    com_texto = total - origem_texto["sem"]
    divergentes = []
    for conceito in sorted(conhecidos, key=ordem_id):
        do_wikidata = {normalizar(r) for r in rotulos.en.get(conceito, ())}
        if do_wikidata and normalizar(en_de[conceito]) not in do_wikidata:
            divergentes.append({"id": conceito, "crosswalk": en_de[conceito], "wikidata": sorted(rotulos.en[conceito])})
    usados_por_idioma = Counter(chave.split(":")[0] for chave in artigos_usados)
    relatorio = {
        "fonte": {
            "versao": descricao["versao"],
            "glb_sha256": descricao["sha256"],
            "nos": len(arvore.nomes),
            "malhas": len(malhas),
            "triangulos": sum(arvore.triangulos[i] or 0 for i in malhas),
        },
        "crosswalk": {
            "linhas_uteis": len(crosswalk),
            "ids_fma": len({i for i, _ in crosswalk.values() if i.startswith("FMA")}),
            "ids_uberon": len({i for i, _ in crosswalk.values() if i.startswith("UBERON")}),
            "linhas_fora": sorted(linhas_fora),
            "correcoes_da_apm": sorted(correcoes),
        },
        "estruturas": total,
        "pecas": sum(len(nos) for nos in pecas.values()),
        "conceitos_de_navegacao": len(conceitos),
        "por_sistema": {
            s["id"]: {"estruturas": s["estruturas"], "pecas": pecas_por_sistema[s["id"]], "triangulos_origem": triangulos_por_sistema[s["id"]]}
            for s in lista_sistemas
        },
        "fora_do_corpo": {
            arvore.nomes[no]: {"motivo": fora_do_no[no], "malhas": len(lista), "triangulos": sum(arvore.triangulos[i] or 0 for i in lista)}
            for no, lista in sorted(fora_do_corpo.items())
        },
        "descartadas": descartadas,
        "herdaram_o_identificador": herdadas,
        "em_varios_sistemas": sorted(em_varios_sistemas, key=lambda e: ordem_id(str(e["id"]))),
        "com_varias_pecas": varias_pecas,
        "sem_parte_de": sorted(sem_parte),
        "rotulo_diferente_no_wikidata": divergentes,
        "nome_pt": {
            "por_fonte": dict(sorted(fontes_nome.items())),
            "por_sistema": {s["id"]: dict(sorted(nome_por_sistema[s["id"]].items())) for s in lista_sistemas},
            "com_nome": com_nome,
            "com_nome_pct": round(100 * com_nome / total, 1),
            "nomes_da_apm": len(nomes_apm),
            "traduzidos_em_revisao": [
                {"id": c, "en": en_de[c], "pt": str(termos[c]["pt"]), "sistema": sistema_de.get(c, "(grupo)")}
                for c in sorted(termos, key=ordem_id)
                if termos[c].get("f") == "traducao"
            ],
            "so_ingles": [{"id": c, "en": en_de[c]} for c in sorted(pendentes_nome, key=ordem_id)],
            # Nome automático errado na fonte, trocado pela tradução do rótulo (conteudo/nomes-en-pt.json).
            "substituidos": sorted(nomes_substituidos, key=lambda e: ordem_id(e["id"])),
            "com_lado_fora_do_nome": sum(1 for e in (*indice, *conceitos) if "l" in e),
        },
        "texto": {
            "com_texto": com_texto,
            "com_texto_pct": round(100 * com_texto / total, 1),
            "por_origem": dict(sorted(origem_texto.items())),
            "por_sistema": {s["id"]: dict(sorted(texto_por_sistema[s["id"]].items())) for s in lista_sistemas},
            "conceitos_de_navegacao_com_texto": sum(1 for c in grupos if c in texto_de),
            "artigos_usados": dict(sorted(usados_por_idioma.items())),
            "traducoes_pendentes": len(descricoes.pendentes),
            "textos_da_apm": len(textos_apm),
            "capturado_em": descricoes.capturado_em,
            "sem_texto": sorted(sem_texto, key=lambda e: (ordem_sistema[e["s"]], e["en"].lower(), ordem_id(e["id"]))),
        },
        "sha256": {"indice-fem.json": sha_indice, "termos-pt-fem.json": sha_termos, "descricoes-pt-fem.json": sha_descricoes},
    }
    gravar_json(RAIZ / "relatorio-feminino.json", relatorio, compacto=False)

    print(f"feminino — estruturas: {total} ({relatorio['pecas']} peças); conceitos de navegação: {len(conceitos)}")
    print("feminino — por sistema: " + ", ".join(f"{s['id']}={s['estruturas']}" for s in lista_sistemas))
    print(
        f"feminino — nome em português: {com_nome} ({relatorio['nome_pt']['com_nome_pct']}%) — "
        + ", ".join(f"{k}={v}" for k, v in sorted(fontes_nome.items()))
    )
    print(
        f"feminino — texto descritivo: {com_texto} ({relatorio['texto']['com_texto_pct']}%) — "
        + ", ".join(f"{k}={v}" for k, v in sorted(origem_texto.items()))
        + f"; traduções pendentes: {len(descricoes.pendentes)}"
    )
    print(
        f"feminino — fora do corpo: {sum(len(v) for v in fora_do_corpo.values())} malhas; descartadas: {len(descartadas)}; "
        f"herdaram o identificador: {len(herdadas)}; sem 'parte de': {len(sem_parte)}"
    )
    return 0


def main() -> int:
    analisador = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    analisador.add_argument("--corpo", choices=("m", "f", "todos"), default="todos", help="corpo a preparar (padrão: os dois)")
    analisador.add_argument("--sem-malhas", action="store_true", help="não baixa nem extrai as malhas (só dados e nomes)")
    analisador.add_argument("--saida", type=Path, default=SAIDA_PADRAO, help="diretório de saída (padrão: frontend/public/atlas)")
    analisador.add_argument(
        "--traducao-pendente",
        action="store_true",
        help="não falha por nome ou artigo em inglês sem tradução: omite e lista em .cache/",
    )
    analisador.add_argument(
        "--gravar-arvore",
        action="store_true",
        help="corpo feminino: só regrava fontes/hra/arvore.json a partir do GLB e para (ao trocar a versão da fonte)",
    )
    argumentos = analisador.parse_args()
    saida = argumentos.saida.resolve()
    try:
        if argumentos.gravar_arvore:
            descricao = json.loads((FONTES / "malhas-fem.json").read_text(encoding="utf-8"))
            gravar_arvore_hra(descricao, baixar_glb_hra(descricao))
            return 0
        if argumentos.corpo in ("m", "todos"):
            executar(saida, com_malhas=not argumentos.sem_malhas, traducao_pendente=argumentos.traducao_pendente)
        if argumentos.corpo in ("f", "todos"):
            executar_feminino(saida, com_malhas=not argumentos.sem_malhas, traducao_pendente=argumentos.traducao_pendente)
        return 0
    except ErroPipeline as erro:
        print(f"ERRO: {erro}", file=sys.stderr)
        return 1
    except (OSError, json.JSONDecodeError, KeyError, zipfile.BadZipFile, struct.error) as erro:
        print(f"ERRO: {type(erro).__name__}: {erro}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
