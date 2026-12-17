# Fontes do atlas de anatomia (ADR-0028, ADR-0029)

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
| Consultas | `wikidata/ta2.rq`, `wikidata/ta98.rq`, `wikidata/fma_pt.rq`; na v1: `wikidata/artigos.rq`, `wikidata/apelidos_pt.rq` |
| Resultados | `wikidata/ta2.csv` (P1402 FMA ↔ P7173 TA2), `wikidata/ta98.csv` (P1402 ↔ P1323 TA98), `wikidata/fma_pt.csv` (rótulos em português por FMA); na v1: `wikidata/artigos.csv` (artigo da Wikipédia em português e em inglês por FMA) e `wikidata/apelidos_pt.csv` (outros nomes em português, usados na busca e em "Também chamado") |

Serve para ligar o identificador FMA do BodyParts3D ao TA2 da tabela de termos, ao artigo da
Wikipédia e, em último caso, como fonte do nome em português. CC0 não exige crédito; citamos por
transparência.

## 4. Wikipédia — texto descritivo (v1, ADR-0029)

| | |
|---|---|
| Fonte | Wikipédia em português (`pt.wikipedia.org`) e em inglês (`en.wikipedia.org`), pela API pública (`/w/api.php`) |
| O que foi capturado | Só a **introdução** de cada artigo, em texto puro, com título, `pageid`, **`revid`** (a revisão exata) e data da revisão |
| Arquivos | `wikipedia/pt.json` (517 artigos) e `wikipedia/en.json` (191 artigos, só de conceitos sem artigo em português) |
| Data da captura | 16/12/2026 (campo `capturado_em` de cada arquivo) |
| Licença | **CC BY-SA 4.0** (`https://creativecommons.org/licenses/by-sa/4.0/`), a licença do texto da Wikipédia |
| Como foi capturado | `../capturar_wikipedia.py` (uma vez; nunca no build nem no deploy) |

**O que entra no atlas.** O `preparar.py` usa 648 desses artigos (484 em português, 164 em inglês):
corta a introdução em fim de frase até 900 caracteres, tira resto de marcação e publica em
`descricoes-pt.json`. Páginas de desambiguação e redirecionamentos para outro assunto ficam fora
(`../relatorio-textos.json` lista os recusados).

**Atribuição** (o que a licença pede: fonte, autores, licença, indicação de alteração). Cada ficha
mostra: `Fonte: Wikipédia, artigo «título»` com link para **a revisão usada**
(`…/w/index.php?oldid=<revid>`), `CC BY-SA 4.0` com link para a licença e `autores` com link para o
histórico do artigo (`…/w/index.php?curid=<pageid>&action=history`), que é onde a Wikipédia registra
quem escreveu. Texto cortado leva "(trecho inicial)". A tela "Créditos e licenças" repete a fonte e
a nota de alterações, que também vão dentro do arquivo.

**Tradução.** Os 164 trechos em inglês foram traduzidos para o português por modelo de linguagem,
uma vez, em 16/12/2026, e ficam versionados em `../conteudo/traducoes-en-pt.json` (uma entrada por
`revid`, com o resumo do trecho em inglês: se a captura mudar, a tradução antiga é recusada). A
tradução é obra derivada e sai sob a mesma **CC BY-SA 4.0**; a ficha diz "Tradução automática do
inglês, em revisão" e o link aponta para o artigo em inglês. Nenhuma tradução passou por revisão
humana (pendência da área científica).

**ShareAlike.** Como a tabela de nomes, os textos saem num arquivo separado (`descricoes-pt.json`)
sob CC BY-SA 4.0. O parecer jurídico (P-91) cobre os dois arquivos.

**O que a página nunca faz:** falar com a Wikipédia ou com o Wikidata. O associado só sai para lá
se clicar no link da fonte.

## 5. Camada da APM

`../conteudo/apm.json` guarda nomes e textos corrigidos pela área científica, por identificador
FMA. É conteúdo da APM: prevalece sobre a fonte aberta e sai marcado como revisto pela APM, sem
link externo. Nasce vazio. Um nome corrigido entra em `termos-pt.json` e um texto em
`descricoes-pt.json`, que são arquivos CC BY-SA 4.0: o que a APM puser ali sai sob a mesma licença.

## 6. Como conferir e como recapturar

```bash
cd ferramentas/atlas/fontes
sha256sum -c SHA256SUMS          # todas as linhas devem terminar em "OK" ou "SUCESSO"
```

Recapturar uma fonte é decisão, não rotina: muda o conteúdo publicado e, no caso do Z-Anatomy, a
licença. Ao recapturar: substituir os arquivos, refazer o `SHA256SUMS` (`sha256sum` de todos os
arquivos das quatro pastas), atualizar as datas e o commit deste documento e do `malhas.json`,
rodar o pipeline e comparar `../relatorio-nomes.json`, `../relatorio-textos.json` e
`../relatorio-malhas.json` com os anteriores.

A Wikipédia e os dois arquivos novos do Wikidata se recapturam com `../capturar_wikipedia.py`, que
refaz as linhas deles no `SHA256SUMS`. O que mudar em inglês pede tradução nova antes de o pipeline
voltar a passar (`docs/ATLAS.md` §2.2).
