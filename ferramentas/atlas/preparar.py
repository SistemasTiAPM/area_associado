#!/usr/bin/env python3
"""Pipeline do atlas de anatomia, etapa 1 de 2 (ADR-0028): dados e nomes.

O que faz, em ordem:
  1. Confere o sha256 de toda fonte capturada em `fontes/` (`fontes/SHA256SUMS`).
  2. Baixa o zip de malhas do BodyParts3D 4.0 (CC BY 4.0, LSDB Archive), confere o sha256
     fixado em `fontes/malhas.json` e extrai só arquivos `FJ<n>[M].obj`.
  3. Define as estruturas: cada arquivo de elemento (FJ) vai para o conceito FMA mais
     específico que o contém na árvore IS-A.
  4. Classifica cada estrutura num sistema (`sistemas.json`).
  5. Junta os nomes: latim e português pela terminologia (TA2), usando o Wikidata como ponte
     FMA -> TA2 e, na falta, o nome em inglês. Lateralidade vira campo próprio.
  6. Grava `indice.json` e `termos-pt.json` na saída, o plano de conversão em `.cache/` e o
     relatório de cobertura em `relatorio-nomes.json`.

Sem dependência fora da biblioteca padrão. Roda fora da imagem e do build da SPA.
Uso: python3 -I preparar.py [--sem-malhas] [--saida DIR]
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

RAIZ_ISA = "FMA62955"
NIVEIS_GRUPO = 2
TAMANHO_NOME = 120

# Elementos espelhados do BodyParts3D levam o sufixo "M" (ex.: FJ1682M).
NOME_ELEMENTO = re.compile(r"^FJ\d{1,6}M?\.obj$")
ID_CONCEITO = re.compile(r"^FMA\d{1,7}$")
ID_ELEMENTO = re.compile(r"^FJ\d{1,6}M?$")
LADO = re.compile(r"\b(left|right)\b", re.IGNORECASE)
NAO_ALFANUMERICO = re.compile(r"[^a-z0-9]+")
ESPACOS = re.compile(r"\s+")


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


def executar(saida: Path, com_malhas: bool) -> int:
    fontes = conferir_fontes()
    malhas = json.loads((FONTES / "malhas.json").read_text(encoding="utf-8"))

    pasta_obj: Path | None = None
    if com_malhas:
        zip_malhas = baixar_zip(malhas)
        pasta_obj = extrair_malhas(zip_malhas, malhas["sha256"])

    estruturas, nomes, pai = montar_estruturas()
    partof = ancestrais_partof()
    sistemas, outros = carregar_sistemas()
    terminologia = Terminologia()

    if pasta_obj is not None:
        faltando = sorted(e for grupo in estruturas.values() for e in grupo if not (pasta_obj / f"{e}.obj").is_file())
        if faltando:
            raise ErroPipeline(f"{len(faltando)} elementos sem malha no zip (ex.: {faltando[:5]}).")

    indice: list[dict] = []
    termos: dict[str, dict[str, str]] = {}
    plano: dict[str, list[dict]] = defaultdict(list)
    fontes_nome: Counter[str] = Counter()
    como_classificou: Counter[str] = Counter()
    por_sistema: Counter[str] = Counter()
    elementos_por_fonte: Counter[str] = Counter()
    sem_nome: list[str] = []
    sobras: list[str] = []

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
        if como == "sobra":
            sobras.append(nome_en)

        entrada: dict[str, object] = {"id": conceito, "s": sistema, "en": titulo(nome_en)}
        lado = lado_de(nome_en)
        if lado:
            entrada["l"] = lado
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
            "versao": 1,
            "licenca": "CC BY 4.0",
            "atribuicao": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
            "origem": origem,
            "sistemas": lista_sistemas,
            "estruturas": indice,
        },
        compacto=True,
    )
    sha_termos = gravar_json(
        saida / "termos-pt.json",
        {
            "versao": 1,
            "licenca": "CC BY-SA 4.0",
            "url_licenca": "https://creativecommons.org/licenses/by-sa/4.0/",
            "atribuicao": [
                "Z-Anatomy (tabela de termos TA2, tradução para o português de Ana Teresa Bigio) — CC BY-SA 4.0",
                "Wikidata (ponte de identificadores FMA–TA2 e rótulos) — CC0",
            ],
            "alteracoes": "Termos selecionados e associados às estruturas do BodyParts3D; lateralidade separada; texto normalizado.",
            "origem": origem,
            "termos": termos,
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

    print(f"estruturas: {total} ({total_elementos} elementos)")
    print("por sistema: " + ", ".join(f"{s['id']}={s['estruturas']}" for s in lista_sistemas))
    print(
        f"nome em português: {com_nome} ({relatorio['nome_pt']['com_nome_proprio_pct']}%) próprios, "
        f"{fontes_nome['grupo']} só do grupo, {fontes_nome['sem']} só em inglês"
    )
    print(f"sem sistema: {len(sobras)}")
    return 0


def main() -> int:
    analisador = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    analisador.add_argument("--sem-malhas", action="store_true", help="não baixa nem extrai as malhas (só dados e nomes)")
    analisador.add_argument("--saida", type=Path, default=SAIDA_PADRAO, help="diretório de saída (padrão: frontend/public/atlas)")
    argumentos = analisador.parse_args()
    try:
        return executar(argumentos.saida.resolve(), com_malhas=not argumentos.sem_malhas)
    except ErroPipeline as erro:
        print(f"ERRO: {erro}", file=sys.stderr)
        return 1
    except (OSError, json.JSONDecodeError, KeyError, zipfile.BadZipFile) as erro:
        print(f"ERRO: {type(erro).__name__}: {erro}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
