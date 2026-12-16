# Fontes do atlas de anatomia (ADR-0028)

Cópia fiel, com data e resumo, de tudo o que o pipeline (`../preparar.py`, `../converter.mjs`) lê de
terceiros, mais a prova da licença de cada fonte **na data da captura**. Captura feita em
**16/12/2026**. Os resumos sha256 estão em `SHA256SUMS` (conferidos pelo `preparar.py` antes de
qualquer leitura) e, para o arquivo de malhas, em `malhas.json`.

Nada aqui veio do EasyAnat nem de qualquer atlas comercial: só a ideia é comum.

## 1. BodyParts3D 4.0 — geometria e hierarquia

| | |
|---|---|
| Autor | The Database Center for Life Science (DBCLS), Japão |
| Licença | **CC BY 4.0** (`bodyparts3d/lic.html`, "Last updated: 2025/02/27") |
| Página da licença | `https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html` |
| Página de download | `https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html` (`bodyparts3d/download.html`) |
| Descrição dos dados | `bodyparts3d/README_e.html` |
| Malhas | `isa_BP3D_4.0_obj_99.zip`, 142.717.267 bytes, sha256 em `malhas.json` (**não versionado**: o `preparar.py` baixa e confere) |
| Tabelas | `bodyparts3d/isa_*.txt` e `bodyparts3d/partof_*.txt` (elemento → conceito FMA, relações de inclusão, nomes em inglês) |

Crédito exigido, exatamente como a licença pede (é o que a tela "Créditos e licenças" mostra):

> BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

Alterações feitas pela APM, a declarar junto do crédito: malhas agrupadas por sistema,
simplificadas, convertidas para glTF e reorientadas; as cores são da APM.

Limites conhecidos da fonte: só o corpo masculino; segmentação por imagem, sem revisão clínica
formal; a citação do DBCLS não significa parceria nem endosso.

## 2. Z-Anatomy — tabela de termos (só os nomes)

| | |
|---|---|
| Repositório | `Z-Anatomy/Models-of-human-anatomy` (GitHub) |
| Commit fixado | `4a317a3b751835be3f4dcbc5550d3b7cd2cb8e97` (`zanatomy/COMMIT`) |
| Arquivo usado | `zanatomy/TA2.csv` (colunas `TA2ID`, `English`, `Latin`, `Portugues`, …) |
| Licença na data da captura | **CC BY-SA 4.0** — "All the code and content shared by 'Z-Anatomy' is under CC-BY-SA 4.0 (Before 2027) or CC-BY-NC-SA 4.0 license (From 2027)" (`zanatomy/Z-LICENSE.txt`, cópia em texto do documento apontado por `zanatomy/License.txt`) |
| Guia de uso do autor | `zanatomy/Z-GUIA-USO.txt` |

**Por que a data importa.** O autor anuncia que o que ele publicar a partir de 2027 sai em
CC BY-NC-SA. A licença CC é irrevogável para a cópia já recebida: esta captura, de 16/12/2026 e no
commit acima, segue em CC BY-SA 4.0. **Não atualizar o `TA2.csv` a partir do repositório depois de
31/12/2026** sem parecer jurídico: uma cópia nova viria sob a licença nova.

**O que usamos e o que não usamos.** Só a tabela de termos (identificador TA2, latim, inglês,
português). **Nenhuma malha do Z-Anatomy** entra no atlas: o modelo deles inclui peças de terceiros
sob licença não comercial, e o autor afirma no Z-LICENSE que integrar o modelo num aplicativo exige
abrir o código desse aplicativo.

Consequência da licença (ShareAlike): a tabela de nomes derivada é publicada como arquivo separado
(`termos-pt.json`), sob CC BY-SA 4.0, com a atribuição e a nota de alterações dentro do próprio
arquivo. A tela de créditos diz isso ao associado. Se a exceção cabe no termo de uso da Minha APM
é a pendência jurídica que bloqueia abrir o atlas a todos (`docs/PENDENCIAS.md`).

Crédito mostrado: `Z-Anatomy (tabela de termos TA2) — CC BY-SA 4.0`.

## 3. Wikidata — ponte entre identificadores

| | |
|---|---|
| Licença | **CC0 1.0** (dados estruturados do Wikidata) |
| Serviço | `https://query.wikidata.org/sparql` |
| Consultas | `wikidata/ta2.rq`, `wikidata/ta98.rq`, `wikidata/fma_pt.rq` |
| Resultados | `wikidata/ta2.csv` (P1402 FMA ↔ P7173 TA2), `wikidata/ta98.csv` (P1402 ↔ P1323 TA98), `wikidata/fma_pt.csv` (rótulos em português por FMA) |

Serve para ligar o identificador FMA do BodyParts3D ao TA2 da tabela de termos e, em último caso,
como fonte do nome em português. CC0 não exige crédito; citamos por transparência.

## 4. Como conferir e como recapturar

```bash
cd ferramentas/atlas/fontes
sha256sum -c SHA256SUMS          # todas as linhas devem terminar em "OK" ou "SUCESSO"
```

Recapturar uma fonte é decisão, não rotina: muda o conteúdo publicado e, no caso do Z-Anatomy, a
licença. Ao recapturar: substituir os arquivos, refazer o `SHA256SUMS` (`sha256sum` de todos os
arquivos das três pastas), atualizar as datas e o commit deste documento e do `malhas.json`,
rodar o pipeline e comparar `../relatorio-nomes.json` e `../relatorio-malhas.json` com os anteriores.
