# Atlas de anatomia 3D — operação

Como gerar os ativos, construir a imagem com eles, ligar o atlas, ler a medição e ler os erros apontados.
As decisões e os motivos estão na [ADR-0028](adr/0028-atlas-de-anatomia.md) (prova de conceito) e na
[ADR-0029](adr/0029-atlas-v1.md) (v1); as fontes e licenças, em
[`ferramentas/atlas/fontes/FONTES.md`](../ferramentas/atlas/fontes/FONTES.md).

## 1. O que existe

| Peça | Onde | Vai para o git? |
|---|---|---|
| Fontes de terceiros (tabelas, textos, licenças, resumos) | `ferramentas/atlas/fontes/` | sim |
| Traduções e camada da APM | `ferramentas/atlas/conteudo/traducoes-en-pt.json`, `apm.json` | sim |
| Pipeline | `ferramentas/atlas/preparar.py`, `converter.mjs`, `sistemas.json`, `package.json` | sim |
| Captura da Wikipédia (só por decisão) | `ferramentas/atlas/capturar_wikipedia.py` | sim |
| Relatórios da última geração | `ferramentas/atlas/relatorio-nomes.json`, `relatorio-textos.json`, `relatorio-malhas.json` | sim |
| Manifesto esperado pelo build | `frontend/atlas-esperado.json` | sim |
| Malhas de origem e intermediários (≈ 600 MB) | `ferramentas/atlas/.cache/` | **não** |
| Ativos gerados (≈ 38 MB) | `frontend/public/atlas/` | **não** |
| Página | `frontend/src/pages/Atlas.tsx`, `frontend/src/atlas/`, `frontend/src/api/atlas.ts` | sim |
| Apontamento de erro | `app/api/v1/atlas.py`, `app/dominio/atlas.py`, tabela `atlas_apontamento` (`sql/020`) | sim |
| Flag | `atlas_anatomia` (`sql/019`), nasce desligada | sim |

O Vite copia `frontend/public/atlas/` para o build, e o FastAPI serve em `/static/spa/atlas/`. Os ativos
são: `manifesto.json`, `indice.json` (estruturas e hierarquia), `termos-pt.json` (nomes),
`descricoes-pt.json` (textos) e 26 `.glb` (13 sistemas em dois níveis).

**A imagem não sai sem o atlas.** O `npm run build` roda `scripts/conferir-atlas.mjs`: o manifesto em
`frontend/public/atlas/` tem de ser idêntico a `frontend/atlas-esperado.json`, cada arquivo tem de existir
com o tamanho e o sha256 declarados e não pode sobrar arquivo na pasta. Se não conferir, o build para e diz
o que rodar. `scripts/deploy.sh` faz a mesma conferência antes do build e gera os ativos quando faltam.

## 2. Gerar os ativos

Roda no host, fora da imagem. Precisa de Python 3 e Node 20+. Baixa 143 MB do arquivo do DBCLS na
primeira vez (depois usa o cache) e leva cerca de um minuto. **Não fala com a Wikipédia nem com o
Wikidata**: lê só o que está em `fontes/` e `conteudo/`.

```bash
cd /home/ubuntu/area_associado/ferramentas/atlas
npm ci --ignore-scripts          # só na primeira vez (dependências do conversor)
python3 -I preparar.py           # confere as fontes, baixa as malhas, monta índice, nomes e textos
node converter.mjs               # gera os GLB, o manifesto e frontend/atlas-esperado.json
node ../../frontend/scripts/conferir-atlas.mjs
```

Saída esperada:

- `preparar.py` termina com as contagens: hoje **1.658 estruturas**, **1.545 conceitos de navegação**,
  nome próprio em português em **65,2 %** e texto descritivo em **61,1 %**, com `traduções pendentes: 0`.
  Se um arquivo de `fontes/` não bater com o `SHA256SUMS`, se o zip não bater com o `malhas.json`, se
  faltar tradução ou se um texto passar do que a página aceita, o script para com erro e não grava nada.
- `converter.mjs` lista os 13 sistemas e termina com o total: **9,0 MB no nível leve** e **27,8 MB no
  detalhado**.
- `conferir-atlas.mjs` → `atlas: 29 arquivos conferidos (37.6 MB) com atlas-esperado.json`.

A geração é determinística: mesmas fontes, mesmos arquivos e mesmos sha. Depois de rodar,
`git status --short frontend/atlas-esperado.json ferramentas/atlas` não deve mostrar diferença. Diferença
ali é **mudança de conteúdo publicado**: revise os `relatorio-*.json` com `git diff` e commite junto.

Só os dados mudaram (nome ou texto corrigido), sem mexer nas malhas:

```bash
python3 -I preparar.py --sem-malhas && node converter.mjs --so-dados
```

### 2.1 Corrigir um nome ou um texto (camada da APM)

`ferramentas/atlas/conteudo/apm.json`, por identificador FMA (o que a lista de erros mostra). O que
estiver aqui prevalece sobre a fonte aberta e sai na ficha como revisto pela APM:

```json
{
  "versao": 1,
  "nomes": { "FMA24475": { "pt": "Fêmur esquerdo", "la": "Os femoris sinistrum" } },
  "textos": { "FMA24475": "Texto revisto pela área científica.\nSegundo parágrafo." }
}
```

Texto: de 40 a 2.000 caracteres, até 24 parágrafos (uma linha por parágrafo), só texto. Depois: gerar os
dados (comando acima), commitar `apm.json`, os relatórios e `frontend/atlas-esperado.json`, e fazer o
deploy. Para corrigir uma **tradução**, edite o campo `pt` da revisão em `conteudo/traducoes-en-pt.json`.

### 2.2 Recapturar a Wikipédia (decisão, não rotina)

```bash
python3 -I capturar_wikipedia.py                 # regrava fontes/wikidata e fontes/wikipedia e o SHA256SUMS
python3 -I preparar.py --sem-malhas --traducao-pendente   # lista o que ficou sem tradução
```

A captura muda o texto publicado. O que mudou em inglês fica pendente em
`.cache/traducoes-pendentes.json` e precisa de tradução nova em `conteudo/traducoes-en-pt.json` antes de o
pipeline voltar a passar sem `--traducao-pendente`. Atualize as datas do `FONTES.md`. O `TA2.csv` do
Z-Anatomy **não** se recaptura depois de 31/12/2026 sem parecer jurídico (`FONTES.md` §2).

### Números da geração de 17/12/2026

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

Origem: 6.681.030 triângulos em 2.234 arquivos. As malhas não mudaram desde 16/12/2026.

Nomes: 1.081 estruturas (65,2 %) com nome próprio em português; 195 só com o nome do grupo; 382 só em
inglês. Textos: 1.013 estruturas (61,1 %) — 641 do artigo em português, 107 do artigo do grupo, 239
traduzidos do inglês, 26 do grupo traduzidos; **645 sem texto** (lista em `relatorio-textos.json`, fila
da área científica). 648 artigos usados: 484 em português e 164 em inglês.

## 3. Construir e conferir

```bash
cd /home/ubuntu/area_associado
DOCKER_BUILDKIT=0 docker build -t area-associado-teste:build .     # nunca a tag latest: é a de produção
```

No estágio Node o build roda os testes (um deles passa os validadores da página pelos ativos gerados) e a
conferência dos ativos. O Vite avisa que um pedaço passa de 250 kB (`Atlas-….js`, 693 kB, 176 kB
comprimido): é o three, carregado só na rota do atlas. O pedaço inicial (`index-….js`) está em 255 kB,
82 kB comprimido; o teto da RNF-12 é 250 kB comprimido.

Com um container da imagem no ar (`AUTH_MODE=stub`, banco de teste com `sql/000`–`020`):

```bash
docker exec <container> python -m scripts.csp_check              # resultado : conforme
cd frontend && E2E_STUB_TOKEN=<DEV_STUB_TOKEN> npx playwright test e2e/atlas.spec.ts
```

O e2e roda o cenário "flag desligada" ou os dois "flag ligada" conforme o banco de teste; para os
segundos: `UPDATE feature_flag SET ligada = 1 WHERE chave = 'atlas_anatomia';`. Ele falha em qualquer
violação de CSP, confere que nenhum pedido ao servidor leva o identificador de uma estrutura e grava
capturas da tela em `frontend/test-results/`.

## 4. Ligar o atlas em produção

Pré-requisitos: imagem com os ativos implantada, `sql/019` e `sql/020` aplicadas
([PROVISIONAMENTO §2.10 e §2.11](PROVISIONAMENTO.md)). Sem a `sql/020` o atlas funciona, mas "Apontar
erro" responde que o serviço está indisponível.

Com a flag ligada, o atlas aparece **no menu lateral de todos os associados logados**, depois de
"Notícias e ciência". Por isso: **abrir de verdade depende da P-91** (parecer jurídico). Até lá, ligar só
em janela combinada de teste e desligar no fim.

```bash
M="mysql --defaults-extra-file=$HOME/.rds-admin.cnf --ssl-mode=REQUIRED area_associado"
$M -e "UPDATE feature_flag SET ligada = 1 WHERE chave = 'atlas_anatomia';"   # ligar
$M -e "UPDATE feature_flag SET ligada = 0 WHERE chave = 'atlas_anatomia';"   # desligar
$M -e "SELECT chave, ligada FROM feature_flag WHERE chave = 'atlas_anatomia';"
```

A área relê as flags a cada `FLAGS_CACHE_TTL` (60 s): espere um minuto e recarregue a página.

Roteiro de conferência pela tela: abrir "Atlas de anatomia" no menu; esperar o esqueleto; buscar "femur" e
abrir a ficha (nome, "Parte de", texto com a fonte); tocar em "Coxa" na trilha; voltar pelo navegador;
ligar Músculos e Artérias; girar o modelo por uns cinco segundos; "Apontar erro" numa estrutura. **No
iPhone:** ligar todos os sistemas e ver se a aba recarrega sozinha (é o número que falta, P-97).

O endereço de uma estrutura é `https://minha.apm.org.br/area/atlas#e=FMA24475&s=esqueleto`: pode ser
copiado e aberto por outro associado logado. O trecho depois de `#` não é enviado ao servidor.

## 5. Ler a medição

Cada visita grava **pelo menos uma** linha `atlas_medicao` em `evento_uso`, só com números do aparelho. A
primeira sai depois de uns três segundos de arrasto do modelo ou, o que vier antes, quando a aba é ocultada ou
fechada (ou a pessoa troca de página dentro da área).

**Medição de saída (desde 18/12/2026).** Quando a página sai da tela e a cena tem mais triângulos do que na
última medição enviada, ou houve uma perda do contexto de vídeo que ela ainda não contou, sai outra linha, até
quatro por visita (`frontend/src/atlas/medicao.ts`). Sem isso, o que o associado liga depois dos primeiros
segundos de arrasto ficava sem registro: na janela de 18/12 a medição do iPhone saiu com 2 sistemas e os outros
10 foram ligados em seguida. Na linha de saída, `qps` é a fluidez do trecho desde a medição anterior, não a média
da visita. Linhas da mesma visita têm o mesmo `contact_id` e o mesmo `ms_primeiro_quadro`; a que vale como
estado final é a última.

Resumo por dia e classe de aparelho (conta linhas, não visitas):

```bash
$M -e "
SELECT DATE(CONVERT_TZ(ocorrido_em, '+00:00', '-03:00'))              AS dia,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.classe'))               AS classe,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.webgl'))                AS webgl,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.nivel'))                AS nivel,
       JSON_UNQUOTE(JSON_EXTRACT(detalhes, '$.acabamento'))           AS acabamento,
       COUNT(*)                                                       AS medicoes,
       ROUND(AVG(JSON_EXTRACT(detalhes, '$.ms_primeiro_quadro')))     AS ms_primeira_imagem,
       ROUND(AVG(JSON_EXTRACT(detalhes, '$.qps')))                    AS qps_medio,
       MIN(JSON_EXTRACT(detalhes, '$.qps'))                           AS pior_qps,
       MAX(JSON_EXTRACT(detalhes, '$.sistemas'))                      AS max_sistemas,
       MAX(JSON_EXTRACT(detalhes, '$.triangulos_mil'))                AS max_triangulos_mil,
       MAX(JSON_EXTRACT(detalhes, '$.perdas'))                        AS max_perdas
  FROM evento_uso
 WHERE acao = 'atlas_medicao'
 GROUP BY dia, classe, webgl, nivel, acabamento
 ORDER BY dia, classe;"
```

Como ler: `pior_qps` abaixo de 30 com poucos sistemas pede orçamento menor para aquela classe de aparelho
(`frontend/src/atlas/niveis.ts`); `acabamento` = `simples` é o aparelho que caiu sozinho do material com
brilho; `max_perdas` acima de 0 é o navegador que perdeu o contexto gráfico (memória) — no iPhone, é o
sinal para baixar o orçamento do iOS. Linhas com `webgl` diferente de `2` ficaram só com a lista. `qps`
vazio quer dizer que a pessoa saiu antes de girar o modelo o bastante.

Uso do conteúdo, sem dizer qual estrutura: `atlas_estrutura_ver` (sistema e por onde a pessoa chegou:
modelo, busca, lista, trilha ou link), `atlas_buscar` (quantos resultados), `atlas_sistema_alternar`.

## 6. Ler os erros apontados

Quem lê é a área científica; quem roda é o operador, até existir a triagem no backoffice (Onda 6). A
consulta é só de leitura e não mostra quem apontou (só um trecho do HMAC, para ver que dois avisos são da
mesma pessoa).

```bash
cd /home/ubuntu/area_associado
mysql --defaults-extra-file=$HOME/.rds-admin.cnf --ssl-mode=REQUIRED --table area_associado \
  < scripts/atlas_apontamentos.sql
```

Saem duas tabelas: o resumo por estrutura e tipo, e a lista com data, estrutura, tipo, comentário e a
versão do conteúdo que a pessoa via. Saída vazia = nenhum apontamento. Recortes por data ou por estrutura
e saída para planilha estão no cabeçalho do script.

O nome da estrutura não está no banco. Para saber qual é o `FMA…` da lista:

```bash
python3 -I -c "
import json, sys
t = json.load(open('frontend/public/atlas/termos-pt.json'))['termos']
i = {e['id']: e['en'] for e in json.load(open('frontend/public/atlas/indice.json'))['estruturas']}
for f in sys.argv[1:]: print(f, '|', (t.get(f) or {}).get('pt', '—'), '|', i.get(f, '—'))
" FMA24475
```

`versao_conteudo` diz de que geração era o que a pessoa via: os 16 primeiros hexadecimais do sha256 do
arquivo de nomes (tipo `nome`), de textos (`texto`), do índice (`outro`) ou da malha detalhada do sistema
(`modelo`), como estão em `frontend/atlas-esperado.json`. Apontamento de versão antiga pode já estar
corrigido. A correção entra pela camada da APM (§2.1).

Prazo de guarda: 24 meses, **proposta a confirmar com o encarregado** (P-98, `docs/RETENCAO.md`).

## 7. Cache na borda (Cloudflare)

Sem regra, a Cloudflare não guarda `.glb` nem `.json` (não estão na lista de extensões que ela guarda por
padrão): cada visita busca na origem (`cf-cache-status: DYNAMIC`). A regra abaixo faz a borda guardar os
arquivos **versionados** do atlas. Ato do operador, no painel; é a P-95.

**O que a regra não pode pegar:** o `manifesto.json`. Ele é o único arquivo sem versão no endereço e diz
quais são os outros. Se a borda o guardar, depois de um deploy ela entrega o manifesto antigo e a página
recusa os arquivos novos (o sha256 não bate). Por isso a expressão exige o `v=` no endereço.

1. Entrar em `https://dash.cloudflare.com`, escolher a conta e o domínio `apm.org.br`.
2. No menu da esquerda: **Caching** (Cache) → **Cache Rules** (Regras de cache). Em painéis mais novos o
   mesmo lugar aparece em **Rules** (Regras) → **Overview** (Visão geral), aba de regras de cache. Se o
   menu tiver **Page Rules**, não é ali.
3. Botão **Create rule** (Criar regra). Se oferecer modelos (templates), não escolher nenhum.
4. **Rule name** (Nome da regra): `Minha APM - atlas versionado`.
5. Em **When incoming requests match** (Quando as solicitações de entrada corresponderem a), escolher
   **Custom filter expression** (Expressão de filtro personalizada), clicar em **Edit expression** (Editar
   expressão) e colar:

   ```
   (http.host eq "minha.apm.org.br" and starts_with(http.request.uri.path, "/static/spa/atlas/") and starts_with(http.request.uri.query, "v="))
   ```

   Se o painel recusar a função `starts_with`, a mesma regra com `contains`:
   `(http.host eq "minha.apm.org.br" and http.request.uri.path contains "/static/spa/atlas/" and http.request.uri.query contains "v=")`.

6. Em **Then** (Então), seção **Cache eligibility** (Elegibilidade para cache): **Eligible for cache**
   (Elegível para cache).
7. **Edge TTL**: **Use cache-control header if present, bypass cache if not** (usar o cabeçalho
   cache-control se houver; senão, não guardar). A origem já manda um ano, imutável, para arquivo com
   versão.
8. **Browser TTL**: **Respect origin** (Respeitar a origem). Não mexer em **Cache key**.
9. **Place at** (Posição): pode ficar por último.
10. **Deploy** (Implantar). **Não** usar "Save as Draft" (a regra ficaria sem efeito).

**O que não clicar:** não escolher **All incoming requests** (pegaria o site inteiro); não escolher
**Ignore cache-control header and use this TTL** (guardaria respostas de erro); não ligar **Ignore query
string** em Cache key (a versão do arquivo está na consulta); não criar a regra para `/static/` inteiro.

Conferir (a primeira resposta é `MISS`, a segunda `HIT`):

```bash
V=$(curl -s https://minha.apm.org.br/static/spa/atlas/manifesto.json | python3 -I -c "import json,sys; print(json.load(sys.stdin)['indice']['sha'])")
for i in 1 2; do curl -s -o /dev/null -D - "https://minha.apm.org.br/static/spa/atlas/indice.json?v=$V" | grep -i '^cf-cache-status'; done
curl -s -o /dev/null -D - https://minha.apm.org.br/static/spa/atlas/manifesto.json | grep -i '^cf-cache-status'   # DYNAMIC
```

Voltar atrás: na lista de Cache Rules, desligar a chave da regra ou excluí-la; o efeito é imediato. Deploy
não pede limpeza de cache: arquivo novo tem versão nova e, portanto, endereço novo. Se um dia for preciso
tirar um arquivo da borda: **Caching** → **Configuration** (Configuração) → **Purge Cache** (Limpar cache)
→ **Custom Purge** (Limpeza personalizada), pelo endereço completo do arquivo; não usar **Purge
Everything** (Limpar tudo) sem necessidade.

Os nomes em português entre parênteses podem variar com a versão do painel; os em inglês são os da
documentação da Cloudflare em dezembro de 2026.

## 8. O que a página confere sozinha

- Tamanho e sha256 de cada arquivo contra o manifesto, antes de usar; diferença → tela de erro, nada é
  desenhado. Se só o arquivo de textos falhar, o atlas abre e a ficha diz que o texto não pôde ser
  carregado.
- Nome de arquivo do manifesto só no formato esperado, sem caminho nem URL.
- Pedidos de ativos sem cookie e sem seguir redirecionamento, sempre para a própria origem.
- O fragmento do endereço: identificador e sistemas fora do formato ou desconhecidos são ignorados, com
  aviso na tela.
- Links de fonte e de licença só pela allowlist de links externos; o endereço do artigo é montado pela
  página com o idioma e números, nunca lido pronto do arquivo.
- Sem WebGL 2, ou se o navegador perder o contexto gráfico duas vezes: a busca, a lista e as fichas
  continuam.
