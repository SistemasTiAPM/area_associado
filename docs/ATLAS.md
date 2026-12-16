# Atlas de anatomia 3D — operação

Como gerar os ativos, construir a imagem com eles, ligar a prova de conceito e ler o resultado.
A decisão e os motivos estão na [ADR-0028](adr/0028-atlas-de-anatomia.md); as fontes e licenças, em
[`ferramentas/atlas/fontes/FONTES.md`](../ferramentas/atlas/fontes/FONTES.md).

## 1. O que existe

| Peça | Onde | Vai para o git? |
|---|---|---|
| Fontes de terceiros (tabelas, licenças, resumos) | `ferramentas/atlas/fontes/` | sim |
| Pipeline | `ferramentas/atlas/preparar.py`, `converter.mjs`, `sistemas.json`, `package.json` | sim |
| Relatórios da última geração | `ferramentas/atlas/relatorio-nomes.json`, `relatorio-malhas.json` | sim |
| Malhas de origem e intermediários (≈ 600 MB) | `ferramentas/atlas/.cache/` | **não** |
| Ativos gerados (≈ 38 MB) | `frontend/public/atlas/` | **não** |
| Página | `frontend/src/pages/Atlas.tsx`, `frontend/src/atlas/` | sim |
| Flag | `atlas_anatomia` (`sql/019`), nasce desligada | sim |

O Vite copia `frontend/public/atlas/` para o build, e o FastAPI serve em `/static/spa/atlas/`. O
backend não tem código do atlas.

**Consequência prática:** a imagem só leva o atlas se os ativos existirem em `frontend/public/atlas/`
no momento do build. Num clone novo, rode o pipeline (§2) antes do `docker build`. Sem os ativos nada
quebra: com a flag ligada a tela mostra "O atlas ainda não está disponível neste ambiente".

## 2. Gerar os ativos

Roda no host, fora da imagem. Precisa de Python 3 e Node 20+. Baixa 143 MB do arquivo do DBCLS na
primeira vez (depois usa o cache) e leva cerca de um minuto.

```bash
cd /home/ubuntu/area_associado/ferramentas/atlas
npm ci --ignore-scripts          # só na primeira vez (dependências do conversor)
python3 -I preparar.py           # confere as fontes, baixa as malhas, monta índice e nomes
node converter.mjs               # gera os GLB e o manifesto
```

Saída esperada:

- `preparar.py` termina dizendo quantas estruturas e quantos nomes: hoje **1.658 estruturas** e
  **65,2 %** com nome próprio em português. Se um arquivo de `fontes/` não bater com o `SHA256SUMS`, ou
  o zip não bater com o `malhas.json`, o script para com erro e não grava nada.
- `converter.mjs` lista os 13 sistemas e termina com o total: hoje **9,0 MB no nível leve** e
  **27,8 MB no detalhado**.
- `ls ../../frontend/public/atlas | wc -l` → **29** (26 `.glb`, `manifesto.json`, `indice.json`,
  `termos-pt.json`).

A geração é determinística: mesmas fontes, mesmos arquivos e mesmos sha. Compare os dois
`relatorio-*.json` com `git diff` depois de rodar: diferença ali é mudança de conteúdo publicado.

### Números da geração de 16/12/2026

| Sistema | Estruturas | Triângulos (leve) | MB (leve) | Triângulos (detalhado) | MB (detalhado) |
|---|---:|---:|---:|---:|---:|
| Artérias | 426 | 124.078 | 1,4 | 416.652 | 4,2 |
| Veias | 225 | 131.054 | 1,4 | 440.214 | 4,3 |
| Coração | 20 | 14.300 | 0,1 | 47.814 | 0,5 |
| Ossos e cartilagens | 275 | 96.510 | 1,1 | 317.102 | 3,2 |
| Músculos | 408 | 296.036 | 3,1 | 988.028 | 9,7 |
| Sistema nervoso | 135 | 71.730 | 0,8 | 244.462 | 2,4 |
| Sistema respiratório | 33 | 12.866 | 0,1 | 43.458 | 0,4 |
| Sistema digestório | 75 | 28.044 | 0,3 | 95.440 | 0,9 |
| Sistema urogenital | 18 | 3.402 | < 0,1 | 9.496 | 0,1 |
| Órgãos dos sentidos | 34 | 36.288 | 0,4 | 121.846 | 1,2 |
| Glândulas | 5 | 1.264 | < 0,1 | 4.744 | < 0,1 |
| Pele | 3 | 26.904 | 0,3 | 89.686 | 0,9 |
| Outros | 1 | 206 | < 0,1 | 898 | < 0,1 |
| **Total** | **1.658** | **842.682** | **9,0** | **2.819.840** | **27,8** |

Origem: 6.681.030 triângulos em 2.234 arquivos. Com gzip o nível leve cai para 5,8 MB e o detalhado
para 20,0 MB; se a borda comprime `.glb` é a P-95.

Nomes: 1.081 estruturas (65,2 %) com nome próprio em português (227 pela ponte de identificadores, 851
por correspondência do nome em inglês, 3 pelo Wikidata); 195 só com o nome do grupo; 382 só em inglês.

## 3. Construir e conferir

```bash
cd /home/ubuntu/area_associado
DOCKER_BUILDKIT=0 docker build -t area-associado-teste:build .     # nunca a tag latest: é a de produção
```

O build avisa que um pedaço passa de 250 kB (`Atlas-….js`, 671 kB): é o three, carregado só na rota do
atlas. O que não pode crescer é o `index-….js` (hoje 237,6 kB).

Com um container da imagem no ar (`AUTH_MODE=stub`, banco de teste com `sql/000`–`019`):

```bash
docker exec <container> python -m scripts.csp_check              # resultado : conforme
cd frontend && E2E_STUB_TOKEN=<DEV_STUB_TOKEN> npx playwright test e2e/atlas.spec.ts
```

O e2e roda o cenário "flag desligada" ou o "flag ligada" conforme o banco de teste; para o segundo:
`UPDATE feature_flag SET ligada = 1 WHERE chave = 'atlas_anatomia';`. Ele falha em qualquer violação de
CSP e grava capturas do modelo em `frontend/test-results/`.

## 4. Ligar a prova de conceito em produção

Pré-requisitos: imagem com os ativos implantada e `sql/019` aplicada
([PROVISIONAMENTO §2.10](PROVISIONAMENTO.md)).

A flag vale para **todos** os associados logados; o que restringe o público na prova é a rota não
aparecer em menu nenhum. Quem tem o endereço `https://minha.apm.org.br/area/atlas` entra. Por isso:
ligar numa janela combinada, passar o endereço só a quem vai medir e desligar no fim. **Abrir de
verdade depende da P-91** (parecer jurídico).

```bash
M="mysql --defaults-extra-file=$HOME/.rds-admin.cnf --ssl-mode=REQUIRED area_associado"
$M -e "UPDATE feature_flag SET ligada = 1 WHERE chave = 'atlas_anatomia';"   # ligar
$M -e "UPDATE feature_flag SET ligada = 0 WHERE chave = 'atlas_anatomia';"   # desligar
$M -e "SELECT chave, ligada FROM feature_flag WHERE chave = 'atlas_anatomia';"
```

A área relê as flags a cada `FLAGS_CACHE_TTL` (60 s): espere um minuto e recarregue a página.

Roteiro para quem mede, em cada aparelho: abrir `/area/atlas`, esperar o esqueleto, ligar mais dois
sistemas (Músculos e Artérias), **girar o modelo com o dedo por uns cinco segundos**, e sair da página.
O painel "Medição da prévia" mostra os números na hora. No iPhone, ligar todos os sistemas e ver se a
aba recarrega sozinha.

## 5. Ler o resultado

Cada visita grava **uma** linha `atlas_medicao` em `evento_uso`, só com números do aparelho. Ela sai
depois de uns três segundos de arrasto do modelo ou, o que vier antes, quando a aba é ocultada ou
fechada (ou a pessoa troca de página dentro da área):

```bash
$M -e "
SELECT DATE(CONVERT_TZ(ocorrido_em, '+00:00', '-03:00'))              AS dia,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.classe'))               AS classe,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.webgl'))                AS webgl,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.nivel'))                AS nivel,
       COUNT(*)                                                       AS visitas,
       ROUND(AVG(JSON_EXTRACT(detalhes, '$.ms_primeiro_quadro')))     AS ms_primeira_imagem,
       MAX(JSON_EXTRACT(detalhes, '$.ms_primeiro_quadro'))            AS pior_ms,
       ROUND(AVG(JSON_EXTRACT(detalhes, '$.qps')))                    AS qps_medio,
       MIN(JSON_EXTRACT(detalhes, '$.qps'))                           AS pior_qps,
       MAX(JSON_EXTRACT(detalhes, '$.sistemas'))                      AS max_sistemas,
       MAX(JSON_EXTRACT(detalhes, '$.mb_baixados'))                   AS max_mb
  FROM evento_uso
 WHERE acao = 'atlas_medicao'
 GROUP BY dia, classe, webgl, nivel
 ORDER BY dia, classe;"
```

Como ler contra as metas da ADR-0028: `ms_primeira_imagem` ≤ 5000 no celular; `pior_qps` ≥ 30 com
`max_sistemas` ≥ 3; linhas com `webgl` diferente de `2` são aparelhos que ficaram só com a lista (sem
`nivel`). `qps` vazio quer dizer que a pessoa saiu ou trocou de aba antes de girar o modelo o bastante.
Linha com `webgl` = 2 e sem `ms_primeiro_quadro` é quem saiu antes de a primeira imagem aparecer: é o
sinal de carga lenta, e conta contra a meta.

## 6. O que a página confere sozinha

- Tamanho e sha256 de cada arquivo contra o manifesto, antes de usar; diferença → tela de erro, nada é
  desenhado.
- Nome de arquivo do manifesto só no formato esperado (`<sistema>-<nível>.glb`), sem caminho nem URL.
- Pedidos sem cookie e sem seguir redirecionamento, sempre para a própria origem.
- Sem WebGL 2, ou se o navegador perder o contexto gráfico: a busca, a lista e os nomes continuam.
