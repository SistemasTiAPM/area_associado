#!/usr/bin/env python3
"""Pipeline do atlas de anatomia, etapa 1 de 2 (ADR-0028, ADR-0029): dados, nomes e textos.

O que faz, em ordem:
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

Nada aqui fala com a Wikipédia: o texto vem da captura datada em `fontes/wikipedia/`
(`capturar_wikipedia.py`). Sem dependência fora da biblioteca padrão. Roda fora da imagem.
Uso: python3 -I preparar.py [--sem-malhas] [--saida DIR] [--traducao-pendente]
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
import unicodedata
import urllib.error
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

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
TAMANHO_APELIDO = 80
CONTEUDO = RAIZ / "conteudo"
URL_BY_SA = "https://creativecommons.org/licenses/by-sa/4.0/"

# Elementos espelhados do BodyParts3D levam o sufixo "M" (ex.: FJ1682M).
NOME_ELEMENTO = re.compile(r"^FJ\d{1,6}M?\.obj$")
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


def baixar_zip(descricao: dict) -> Path:
    """Baixa o zip de malhas (se faltar) e confere tamanho e sha256 fixados."""
    destino = CACHE / "zips" / descricao["arquivo"]
    destino.parent.mkdir(parents=True, exist_ok=True)
    if destino.is_file() and sha256_arquivo(destino) == descricao["sha256"]:
        return destino
    url = descricao["url"]
    if not url.startswith("https://dbarchive.biosciencedbc.jp/"):
        raise ErroPipeline("URL do zip fora do LSDB Archive: só a distribuição CC BY 4.0 é aceita.")
    parcial = destino.with_suffix(destino.suffix + ".part")
    resumo = hashlib.sha256()
    total = 0
    pedido = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    try:
        with urllib.request.urlopen(pedido, timeout=TEMPO_REDE) as resposta, parcial.open("wb") as saida:
            while bloco := resposta.read(BLOCO):
                total += len(bloco)
                if total > TETO_ZIP:
                    raise ErroPipeline("Zip maior que o teto: download interrompido.")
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
            f"sha256 do zip não confere (obtido {resumo.hexdigest()}): a distribuição mudou; "
            "revise a licença antes de atualizar fontes/malhas.json."
        )
    parcial.replace(destino)
    return destino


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


def carregar_sistemas() -> tuple[list[dict], dict]:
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
    return sistemas, dados["outros"]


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


def ler_apelidos() -> dict[str, list[str]]:
    """FMA -> apelidos em português do Wikidata (CC0), saneados, em ordem estável."""
    achados: dict[str, list[str]] = defaultdict(list)
    with (FONTES / "wikidata" / "apelidos_pt.csv").open(encoding="utf-8", newline="") as arquivo:
        for linha in csv.DictReader(arquivo):
            fma, apelido = (linha.get("fma") or "").strip(), sanear(linha.get("apelido") or "")
            if fma.isdigit() and apelido and len(apelido) <= TAMANHO_APELIDO and not any(c.isdigit() for c in apelido):
                achados["FMA" + fma].append(titulo(apelido))
    return {c: sorted(dict.fromkeys(lista), key=lambda a: (normalizar(a), a)) for c, lista in achados.items()}


class Descricoes:
    """Texto descritivo por conceito: captura da Wikipédia + tradução versionada + camada da APM."""

    def __init__(self) -> None:
        self.artigo_do_conceito: dict[tuple[str, str], str] = {}  # (FMA, idioma) -> título pedido
        self.artigos: dict[str, dict[str, dict]] = {"pt": {}, "en": {}}  # idioma -> título pedido -> artigo
        self.capturado_em: dict[str, str] = {}
        self.redirects_recusados: list[str] = []
        self.traducoes: dict[str, dict[str, str]] = {}
        self.pendentes: dict[str, dict[str, str]] = {}
        self.usados: dict[str, dict[str, object]] = {}  # chave do artigo -> entrada de saída
        self._ler_ligacoes()
        for idioma in ("pt", "en"):
            self._ler_captura(idioma)
        self._ler_traducoes()

    def _ler_ligacoes(self) -> None:
        with (FONTES / "wikidata" / "artigos.csv").open(encoding="utf-8", newline="") as arquivo:
            for linha in csv.DictReader(arquivo):
                fma, idioma, nome = (linha.get("fma") or "").strip(), (linha.get("idioma") or "").strip(), linha.get("titulo") or ""
                if fma.isdigit() and idioma in ("pt", "en") and nome:
                    self.artigo_do_conceito[("FMA" + fma, idioma)] = nome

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

    def _ler_captura(self, idioma: str) -> None:
        dados = json.loads((FONTES / "wikipedia" / f"{idioma}.json").read_text(encoding="utf-8"))
        self.capturado_em[idioma] = str(dados["capturado_em"])
        for artigo in dados["artigos"]:
            pedido, pagina = str(artigo["titulo"]), str(artigo["pagina"])
            if not isinstance(artigo["pageid"], int) or not isinstance(artigo["revid"], int):
                raise ErroPipeline(f"wikipedia/{idioma}.json: artigo sem pageid ou revid ({pedido}).")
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


def ler_camada_apm(conhecidos: set[str]) -> tuple[dict[str, dict[str, str]], dict[str, str]]:
    """(nomes, textos) corrigidos pela APM, por conceito. Arquivo ausente = camada vazia."""
    caminho = CONTEUDO / "apm.json"
    if not caminho.is_file():
        return {}, {}
    dados = json.loads(caminho.read_text(encoding="utf-8"))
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
    sistemas, outros = carregar_sistemas()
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
        {"sistemas": [{"id": s["id"], "estruturas": plano[s["id"]]} for s in lista_sistemas]},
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


def main() -> int:
    analisador = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    analisador.add_argument("--sem-malhas", action="store_true", help="não baixa nem extrai as malhas (só dados e nomes)")
    analisador.add_argument("--saida", type=Path, default=SAIDA_PADRAO, help="diretório de saída (padrão: frontend/public/atlas)")
    analisador.add_argument(
        "--traducao-pendente",
        action="store_true",
        help="não falha por artigo em inglês sem tradução: omite o texto e lista em .cache/traducoes-pendentes.json",
    )
    argumentos = analisador.parse_args()
    try:
        return executar(argumentos.saida.resolve(), com_malhas=not argumentos.sem_malhas, traducao_pendente=argumentos.traducao_pendente)
    except ErroPipeline as erro:
        print(f"ERRO: {erro}", file=sys.stderr)
        return 1
    except (OSError, json.JSONDecodeError, KeyError, zipfile.BadZipFile) as erro:
        print(f"ERRO: {type(erro).__name__}: {erro}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
