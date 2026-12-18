"""Pipeline offline do atlas (ferramentas/atlas/preparar.py): leitura da fonte do corpo feminino (ADR-0031).

O pipeline roda fora da imagem e lê arquivo baixado de terceiro (o GLB e o crosswalk do HuBMAP).
Estes testes cobrem o que decide se um arquivo desses é aceito: o identificador do crosswalk, o
bloco JSON do GLB e a árvore de nós. Sem rede e sem as fontes: tudo é fabricado aqui.
"""

from __future__ import annotations

import importlib.util
import json
import struct
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def preparar():
    caminho = RAIZ / "ferramentas" / "atlas" / "preparar.py"
    especificacao = importlib.util.spec_from_file_location("atlas_preparar", caminho)
    assert especificacao and especificacao.loader
    modulo = importlib.util.module_from_spec(especificacao)
    sys.modules["atlas_preparar"] = modulo
    try:
        especificacao.loader.exec_module(modulo)
        yield modulo
    finally:
        sys.modules.pop("atlas_preparar", None)


def _glb(cabecalho: dict, *, magia: bytes = b"glTF", versao: int = 2, sobra: int = 0, tipo: bytes = b"JSON") -> bytes:
    corpo = json.dumps(cabecalho).encode("utf-8")
    corpo += b" " * (-len(corpo) % 4)
    binario = b"\x00" * 8
    total = 12 + 8 + len(corpo) + 8 + len(binario) + sobra
    return (
        struct.pack("<4sII", magia, versao, total)
        + struct.pack("<I4s", len(corpo), tipo)
        + corpo
        + struct.pack("<I4s", len(binario), b"BIN\x00")
        + binario
    )


def _cabecalho() -> dict:
    """Raiz com dois filhos: um grupo com uma malha de 2 triângulos e uma malha de 1 triângulo sem índices."""
    return {
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0]}],
        "nodes": [
            {"name": "VH_F", "children": [1, 3]},
            {"name": "VH_F_grupo", "children": [2]},
            {"name": "VH_F_peca_a", "mesh": 0},
            {"name": "VH_F_peca_b", "mesh": 1},
        ],
        "meshes": [
            {"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]},
            {"primitives": [{"attributes": {"POSITION": 2}}]},
        ],
        "accessors": [{"count": 4}, {"count": 6}, {"count": 3}],
    }


@pytest.mark.parametrize(
    ("bruto", "esperado"),
    [
        ("FMA:57991", "FMA57991"),
        ("FMA:0057991", "FMA57991"),
        (" UBERON:0002107 ", "UBERON0002107"),
        ("UBERON:2001553", "UBERON2001553"),
        ("UBERON:2107", None),  # UBERON tem sempre 7 dígitos
        ("UBERON:00021070", None),
        ("FMA57991", None),
        ("CL:0000057", None),
        ("FMA:12a", None),
        ("", None),
    ],
)
def test_identificador_do_crosswalk(preparar, bruto, esperado):
    assert preparar.id_do_crosswalk(bruto) == esperado
    if esperado is not None:
        assert preparar.ID_NO.fullmatch(esperado)


def test_ordem_dos_identificadores_e_estavel(preparar):
    ids = ["UBERON0000002", "FMA7214", "UBERON2001553", "FMA16", "UBERON0000001"]
    assert sorted(ids, key=preparar.ordem_id) == ["FMA16", "FMA7214", "UBERON0000001", "UBERON0000002", "UBERON2001553"]


def test_arvore_sai_do_bloco_json_do_glb(preparar, tmp_path):
    caminho = tmp_path / "modelo.glb"
    caminho.write_bytes(_glb(_cabecalho()))
    arvore = preparar.arvore_do_glb(preparar.ler_cabecalho_glb(caminho))
    assert arvore == {
        "raiz": 0,
        "nos": [
            {"n": "VH_F", "f": [1, 3]},
            {"n": "VH_F_grupo", "f": [2]},
            {"n": "VH_F_peca_a", "t": 2},
            {"n": "VH_F_peca_b", "t": 1},
        ],
    }
    lida = preparar.ArvoreHra(arvore)
    assert [lida.nomes[i] for i in lida.ordem] == ["VH_F", "VH_F_grupo", "VH_F_peca_a", "VH_F_peca_b"]
    assert [lida.nomes[i] for i in lida.malhas()] == ["VH_F_peca_a", "VH_F_peca_b"]
    assert [lida.nomes[i] for i in lida.acima(2)] == ["VH_F_grupo", "VH_F"]


@pytest.mark.parametrize(
    "estragar",
    [
        lambda glb: glb[:10],  # curto demais
        lambda glb: b"XXXX" + glb[4:],  # não é GLB
        lambda glb: glb[:4] + struct.pack("<I", 1) + glb[8:],  # glTF 1
        lambda glb: glb + b"\x00",  # tamanho declarado diferente do arquivo
        lambda glb: glb[:16] + b"BIN\x00" + glb[20:],  # primeiro bloco não é o JSON
        lambda glb: glb[:12] + struct.pack("<I", 0x7FFFFFFF) + glb[16:],  # bloco JSON maior que o arquivo
    ],
)
def test_glb_adulterado_e_recusado(preparar, tmp_path, estragar):
    caminho = tmp_path / "modelo.glb"
    caminho.write_bytes(estragar(_glb(_cabecalho())))
    with pytest.raises(preparar.ErroPipeline):
        preparar.ler_cabecalho_glb(caminho)


def test_glb_com_json_invalido_e_recusado(preparar, tmp_path):
    caminho = tmp_path / "modelo.glb"
    bom = _glb(_cabecalho())
    caminho.write_bytes(bom[:20] + b"{" * 4 + bom[24:])
    with pytest.raises(preparar.ErroPipeline):
        preparar.ler_cabecalho_glb(caminho)


def _mudar(caminho_no_json, valor):
    def aplicar(cabecalho: dict) -> None:
        alvo = cabecalho
        for chave in caminho_no_json[:-1]:
            alvo = alvo[chave]
        if valor is _TIRAR:
            del alvo[caminho_no_json[-1]]
        else:
            alvo[caminho_no_json[-1]] = valor

    return aplicar


_TIRAR = object()


@pytest.mark.parametrize(
    "estragar",
    [
        _mudar(("extensionsUsed",), ["KHR_draco_mesh_compression"]),
        _mudar(("scenes",), [{"nodes": [0, 1]}]),
        _mudar(("scenes",), [{"nodes": [0]}, {"nodes": [1]}]),
        _mudar(("nodes", 2, "name"), "VH_F_peca_b"),  # nome repetido
        _mudar(("nodes", 2, "name"), "../../etc/passwd"),
        _mudar(("nodes", 2, "name"), _TIRAR),
        _mudar(("nodes", 1, "children"), [2, 3]),  # nó com dois pais
        _mudar(("nodes", 1, "children"), [0]),  # ciclo: a raiz vira filha
        _mudar(("nodes", 1, "children"), [9]),  # filho inexistente
        _mudar(("nodes", 0, "children"), [1]),  # nó fora da árvore
        _mudar(("nodes", 3, "mesh"), 0),  # malha usada por dois nós
        _mudar(("nodes", 3, "mesh"), 7),  # malha inexistente
        _mudar(("meshes", 0, "primitives", 0, "mode"), 1),  # linhas, não triângulos
        _mudar(("accessors", 1, "count"), 5),  # não fecha triângulos
        _mudar(("accessors", 1, "count"), "6"),
        _mudar(("meshes",), _TIRAR),
    ],
)
def test_arvore_fora_do_esperado_e_recusada(preparar, estragar):
    cabecalho = _cabecalho()
    estragar(cabecalho)
    with pytest.raises(preparar.ErroPipeline):
        preparar.arvore_do_glb(cabecalho)


def test_arvore_versionada_com_campo_a_mais_e_recusada(preparar):
    with pytest.raises(preparar.ErroPipeline):
        preparar.conferir_arvore({"raiz": 0, "nos": [{"n": "VH_F", "x": 1}]})
    with pytest.raises(preparar.ErroPipeline):
        preparar.conferir_arvore({"raiz": 0, "nos": [{"n": "VH_F", "t": -1}]})
    with pytest.raises(preparar.ErroPipeline):
        preparar.conferir_arvore({"raiz": 1, "nos": [{"n": "VH_F"}]})


def test_arquivos_do_corpo_feminino_versionados_sao_coerentes(preparar):
    """A árvore, o crosswalk, as correções e os sistemas que estão no git se encaixam."""
    descricao = json.loads((preparar.FONTES / "malhas-fem.json").read_text(encoding="utf-8"))
    arvore = preparar.ler_arvore_hra(descricao, None)
    nomes = set(arvore.nomes)
    crosswalk, _ = preparar.ler_crosswalk(nomes)
    correcoes = preparar.ler_correcoes_hra(crosswalk, nomes)
    sistemas, do_no, fora, padrao = preparar.carregar_sistemas_fem(arvore)

    assert len(arvore.malhas()) == 956
    assert len({i for i, _ in crosswalk.values() if i.startswith("FMA")}) == 309
    assert len({i for i, _ in crosswalk.values() if i.startswith("UBERON")}) == 375
    assert all(preparar.ID_NO.fullmatch(i) for i, _ in crosswalk.values())
    assert correcoes and all(par is None or preparar.ID_NO.fullmatch(par[0]) for par in correcoes.values())
    assert set(padrao) <= {s["id"] for s in sistemas}
    # Toda malha cai num sistema ou num nó declarado fora do corpo.
    for indice in arvore.malhas():
        assert any(no in do_no or no in fora for no in (indice, *arvore.acima(indice))), arvore.nomes[indice]


# ---------------------------------------------------------------- nomes traduzidos e substituídos


def _gravar_nomes(preparar, monkeypatch, tmp_path, dados: dict) -> None:
    (tmp_path / "nomes-en-pt.json").write_text(json.dumps(dados), encoding="utf-8")
    monkeypatch.setattr(preparar, "CONTEUDO", tmp_path)


_SUBSTITUICAO = {
    "en": "Left cardiac atrium",
    "pt": "Átrio esquerdo",
    "no_lugar_de": "Atrium gauche",
    "correspondencia": "certa",
    "motivo": "Nome em outra língua.",
}


def test_nomes_traduzidos_sem_arquivo_e_camada_vazia(preparar, monkeypatch, tmp_path):
    monkeypatch.setattr(preparar, "CONTEUDO", tmp_path)
    assert preparar.ler_nomes_traduzidos() == ({}, {})


def test_nomes_traduzidos_e_substituicoes_sao_lidos(preparar, monkeypatch, tmp_path):
    _gravar_nomes(
        preparar,
        monkeypatch,
        tmp_path,
        {
            "nomes": {"FMA14812": {"en": "Celiac trunk", "pt": "tronco celíaco"}},
            "substituicoes": {
                "UBERON0002079": _SUBSTITUICAO,
                "UBERON0004277": {**_SUBSTITUICAO, "en": "Eye muscle", "pt": "Músculos do olho", "no_lugar_de": "Olho", "correspondencia": "errada"},
            },
        },
    )
    nomes, substituicoes = preparar.ler_nomes_traduzidos()
    # O rótulo em inglês fica normalizado (é a chave de comparação com a fonte) e o nome, com inicial maiúscula.
    assert nomes == {"FMA14812": ("celiac trunk", "Tronco celíaco")}
    assert substituicoes["UBERON0002079"] == preparar.Substituicao("left cardiac atrium", "Átrio esquerdo", "Atrium gauche", True)
    assert substituicoes["UBERON0004277"].mantem_termo is False


@pytest.mark.parametrize(
    "dados",
    [
        ["lista", "em vez de objeto"],
        {"nomes": {"XYZ1": {"en": "Celiac trunk", "pt": "Tronco celíaco"}}},
        {"nomes": {"FMA14812": "Tronco celíaco"}},
        {"nomes": {"FMA14812": {"en": "Celiac trunk", "pt": " "}}},
        {"nomes": {"FMA14812": {"en": "", "pt": "Tronco celíaco"}}},
        {"substituicoes": {"UBERON0002079": {k: v for k, v in _SUBSTITUICAO.items() if k != "motivo"}}},
        {"substituicoes": {"UBERON0002079": {k: v for k, v in _SUBSTITUICAO.items() if k != "no_lugar_de"}}},
        {"substituicoes": {"UBERON0002079": {**_SUBSTITUICAO, "correspondencia": "talvez"}}},
        # Substituição que não muda nada.
        {"substituicoes": {"UBERON0002079": {**_SUBSTITUICAO, "no_lugar_de": "Átrio esquerdo"}}},
        # O mesmo identificador como tradução e como substituição.
        {"nomes": {"UBERON0002079": {"en": "Left cardiac atrium", "pt": "Átrio esquerdo"}}, "substituicoes": {"UBERON0002079": _SUBSTITUICAO}},
    ],
)
def test_nomes_traduzidos_fora_do_formato_sao_recusados(preparar, monkeypatch, tmp_path, dados):
    _gravar_nomes(preparar, monkeypatch, tmp_path, dados)
    with pytest.raises(preparar.ErroPipeline):
        preparar.ler_nomes_traduzidos()


def test_nomes_traduzidos_versionados_sao_do_conjunto(preparar):
    """Toda tradução e toda substituição do git é de identificador que a fonte (com as correções) tem."""
    descricao = json.loads((preparar.FONTES / "malhas-fem.json").read_text(encoding="utf-8"))
    arvore = preparar.ler_arvore_hra(descricao, None)
    crosswalk, _ = preparar.ler_crosswalk(set(arvore.nomes))
    correcoes = preparar.ler_correcoes_hra(crosswalk, set(arvore.nomes))
    rotulos: dict[str, set[str]] = {}
    for no, par in {**crosswalk, **correcoes}.items():
        if par is not None:
            rotulos.setdefault(par[0], set()).add(preparar.normalizar(par[1]))

    nomes, substituicoes = preparar.ler_nomes_traduzidos()
    assert nomes and substituicoes
    for identificador, ingles in [*((c, par[0]) for c, par in nomes.items()), *((c, s.en) for c, s in substituicoes.items())]:
        assert ingles in rotulos.get(identificador, set()), identificador
    # Nome com lado no inglês: a tradução diz o lado, para a página não o repetir entre parênteses.
    for identificador, (ingles, portugues) in nomes.items():
        if preparar.lado_de(ingles):
            assert preparar.MENCIONA_LADO.search(preparar.normalizar(portugues)), identificador
