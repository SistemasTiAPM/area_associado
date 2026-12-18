# ADR-0031: Atlas de anatomia — corpo feminino parcial, de fonte aberta

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Sistemas TI (William) · Claude Code (Integrador, Atlas/DBA, Maestro, Sentinela, Vitrine, Estivador)
- **Relacionadas:** ADR-0028 (atlas próprio com dados abertos), ADR-0029 (v1: texto, endereço no fragmento,
  apontamento de erro, ativos conferidos no build), ADR-0013 (CSP sem inline: **não muda**), ADR-0012 (catálogo
  fechado de eventos de uso), ADR-0020 (limite por contagem no banco), ADR-0004 (privilégio por tabela),
  ADR-0025 (direitos do titular). Fora da especificação funcional v2, como o resto do atlas.

## Contexto

O atlas só tinha o corpo masculino: a fonte das malhas (BodyParts3D) não tem outro. Em 18/12/2026 o William
perguntou se dava para escolher o sexo. O levantamento da fonte aberta feminina (P-96) foi feito no mesmo dia,
com o conjunto baixado e medido:

- **Fonte:** HuBMAP Human Reference Atlas, "3D Reference Organ Set for Female", v1.10, **CC BY 4.0**, DOI
  `10.48539/HBM637.DWBM.744`, feito a partir do Visible Human Female (NLM). Um GLB de 375 MB e um `crosswalk.csv`
  que liga cada nó do GLB a um identificador de ontologia.
- **Formato:** 956 malhas, 7,76 milhões de triângulos, sem textura e sem extensão de compressão. Entra no
  pipeline que já existe e não pede nada à CSP.
- **Cobertura:** pele, mama, aparelho reprodutor (útero, ovários, tubas, vagina, ligamentos, placenta e cordão),
  bexiga e vias urinárias, órgãos digestivos, coração e vasos principais, pulmões e árvore brônquica, olhos, boca,
  baço, timo, medula, coluna, sacro, cóccix, ílio e joelho. **Não tem** crânio, costelas, braços, mãos, pés nem
  nervos periféricos; de músculos, só os do olho e o reto femoral. O cérebro do conjunto vem de outro atlas
  (Allen) e o linfonodo é genérico: não são deste corpo.
- **Identificadores:** 309 da FMA e 375 da UBERON. Só 90 coincidem com estruturas do corpo masculino.
- **Não se mistura com o corpo masculino:** são pessoas diferentes. Encaixar útero ou mama no modelo masculino
  ficaria anatomicamente errado. O conjunto masculino da mesma fonte também é parcial, então trocar os dois corpos
  para ela não resolve.

Decisão do William (18/12): oferecer o **corpo feminino parcial**, dizendo com clareza o que falta, em vez de um
seletor de sexo que prometa dois corpos equivalentes.

## Decisão

### 1. Um segundo corpo no mesmo atlas

O atlas passa a ter **corpos**: `m` (masculino, corpo inteiro) e `f` (feminino, parcial). Cada corpo tem índice,
nomes, textos e malhas próprios. O manifesto dos ativos vai para a **versão 3**, com `corpos: [{ id, indice,
termos, descricoes, padrao, sistemas }]`; os arquivos do feminino levam `-fem` (dados) e `fem-` (malhas). O atlas
abre no masculino. A flag continua sendo `atlas_anatomia`: não há flag nova.

Os arquivos do corpo masculino **não mudam um byte** nesta entrega (mesmos sha256 da v1).

### 2. O que entra do conjunto

Tudo o que é do Visible Human Female. Ficam de fora o cérebro (Allen) e o linfonodo genérico. A placenta e o
cordão umbilical, que no conjunto ficam ao lado do corpo, viram um sistema próprio, desligado ao abrir, com uma
nota que explica a posição.

São **14 sistemas**, classificados pela árvore de nós do GLB (`ferramentas/atlas/sistemas-feminino.json`), sem
expressão regular, com o nome que aparece na tela: Ossos e articulações, Sistema genital, Mamas, Sistema
urinário, Sistema digestório, Sistema respiratório, Coração, Vasos sanguíneos, Medula espinal, Olhos, Baço e
timo, Joelhos, Pele e gordura, Placenta e cordão. O nome diz o que a fonte tem (do sistema nervoso só há a
medula; dos sentidos, só os olhos). Ao abrir, ligam-se Ossos e articulações, Sistema genital e Mamas.

### 3. Estrutura, identificador e navegação

- **Estrutura = identificador** do `crosswalk` (FMA ou UBERON, sem os dois-pontos). Peças com o mesmo
  identificador viram uma estrutura só. Malha sem identificador herda o do nó identificado mais próximo acima.
- **"Parte de"** é o nó identificado mais próximo acima na árvore do GLB. Não há "tipo" (classe) nesta fonte.
- **Raiz comum:** o que não tem grupo acima fica pendurado em "corpo humano" (`FMA20394`), a mesma raiz do
  masculino. A página tira a raiz da trilha; sem uma raiz comum, tiraria o último grupo, que é o que situa a
  estrutura.
- **Correções ao crosswalk** ficam em `ferramentas/atlas/conteudo/correcoes-hra.json`, por nó, cada uma com o
  motivo; o arquivo da fonte fica intacto. Hoje são 10 (veia ligada ao identificador da artéria, tipo de tecido
  usado como identificador do ílio, parte superior do duodeno ligada ao identificador do duodeno inteiro, sexta
  vértebra lombar sem identificador). Identificadores conferidos no Wikidata e no serviço de ontologias do
  EMBL-EBI.
- A árvore de nós do GLB é versionada (`fontes/hra/arvore.json`): o preparo de nomes e textos roda sem o
  arquivo de 375 MB.

### 4. Nomes em português

Mesma regra da v1 (rascunho com aviso), nesta ordem: camada da APM → terminologia (TA2 já capturada, pelo
identificador ou pelo nome) → Wikidata → nome do conceito sem lado → **tradução versionada do rótulo em inglês**
→ inglês.

- **Tradução versionada** (`conteudo/nomes-en-pt.json`, seção `nomes`): 236 rótulos que nenhuma fonte dá em
  português. Feita uma vez, sem revisão da área científica; sai na ficha como "Tradução do nome em inglês da
  fonte, em revisão". O pipeline nunca chama serviço de tradução e **para** se faltar tradução.
- **Substituição de nome errado** (mesmo arquivo, seção `substituicoes`): 44 nomes que as fontes dão errados
  (em francês ou latim no campo do português, erro de grafia, nome incompleto, estrutura trocada). Cada uma
  guarda o nome que sai (`no_lugar_de`), o motivo e se a correspondência com o termo está certa (o latim, os
  apelidos e o texto continuam) ou errada (saem). Se a fonte passar a dar outro nome, o pipeline para. Também
  saem marcadas como tradução em revisão. Valem **só para o corpo feminino**.
- **Lado:** quando o rótulo em inglês traz "left"/"right" e o nome em português não o diz, o lado vai no índice e
  a página o mostra entre parênteses. Passa a valer também para **grupos** ("Rim (lado esquerdo)").
- Entrada do arquivo de traduções que não é usada (identificador que saiu do conjunto, nome que a fonte passou
  a ter) derruba o pipeline: o arquivo não acumula sobra.

Os mesmos erros de nome da tabela de termos existem no corpo masculino em produção (por exemplo "Atrium
gauche", "Arteria lienalis", "Ileum", "Bronchi"). Não foram corrigidos aqui, para os arquivos do masculino não
mudarem; a correção fica como pendência (P-102), com a mesma mecânica.

### 5. Textos

Como na v1: introdução do artigo da Wikipédia em português; artigo só em inglês entra traduzido e marcado;
estrutura sem artigo próprio mostra o do grupo, dizendo que é sobre o grupo. A captura do Wikidata passa a
aceitar UBERON (P1554) além de FMA (P1402). O `TA2.csv` do Z-Anatomy **não** foi recapturado.

### 6. Malhas

O conversor lê o GLB do HuBMAP peça a peça, aplica a transformação de cada nó, descarta normais, UV e
materiais, e segue o caminho atual (solda → simplificação → quantização, só `KHR_mesh_quantization`). Como a
fonte tem peças muito densas (a boca tem 1,6 milhão de triângulos), cada estrutura tem **teto de triângulos**:
36 mil no nível leve e 120 mil no detalhado. O orçamento por aparelho da página vale igual para os dois corpos.

### 7. Página

- **Seletor "Corpo"** no topo da página (dois rádios): "Masculino (corpo inteiro)" e "Feminino (órgãos, mama,
  pelve e coluna)". Fica **fora** da parte que é remontada na troca, para o foco não se perder; a troca é
  anunciada a leitores de tela.
- **Aviso fixo no feminino:** "A fonte aberta do corpo feminino não tem crânio, costelas, membros nem músculos.
  Para o corpo inteiro, use o masculino."
- **Trocar de corpo remonta o atlas** (`key` por corpo): cena, seleção e sistemas ligados recomeçam; índice e
  textos já baixados ficam guardados durante a visita.
- **Endereço:** o corpo vai no fragmento (`#c=f&e=…&s=…`); sem `c`, vale o masculino. Valor desconhecido cai no
  masculino. Quem volta ao masculino pelo seletor fica com `#c=m` no endereço (o corpo escolhido é dito, não
  presumido); a seleção e os sistemas do outro corpo não vão junto. O fragmento continua sem ir ao servidor.
- **Créditos por corpo:** HuBMAP e Visible Human como texto; a licença sai pelo link seguro para
  `creativecommons.org` (já na allowlist). Nenhum host novo.

### 8. Banco, API e uso

- **`sql/021`**: em `atlas_apontamento`, entra `corpo CHAR(1) NOT NULL DEFAULT 'm'` (CHECK `m`/`f`),
  `estrutura_id` vai a `VARCHAR(16)` com CHECK `FMA` + até 7 dígitos ou `UBERON` + 7 dígitos, e um CHECK de
  coerência: UBERON só no corpo `f`. Continua **só INSERT**, sem GRANT. O operador aplica **antes** do deploy.
- **`POST /api/v1/atlas/apontamentos`** recebe `corpo` (padrão `m`). O limite de 1 por estrutura e tipo em 24 h
  passa a considerar o corpo. Sem a `sql/021`, responde 503 `recurso_indisponivel` e o resto do atlas funciona.
- **Uso:** todas as ações do atlas levam `corpo`; ação nova `atlas_corpo_trocar` (só o corpo de destino).
  Continua valendo: **nenhum evento leva a estrutura consultada nem o termo buscado**.
- **Titular:** a exportação inclui o corpo de cada apontamento; antes da `sql/021`, sai `m`.

## O que mudou em relação ao plano aprovado

- 14 sistemas, não 13: o joelho ficou próprio (ossos, ligamentos e meniscos de uma articulação só) e os vasos
  do olho ficaram em "órgãos dos sentidos".
- A terminologia vem antes do Wikidata na ordem dos nomes (como no masculino).
- `corpo` em todas as ações de uso do atlas, não só na medição.
- A árvore do GLB é versionada.
- CHECK a mais na `sql/021` (corpo × ontologia).
- O seletor fica no topo da página, não acima dos sistemas, e a troca remonta o atlas por `key` em vez de
  reaproveitar o caminho da perda de contexto.
- Raiz comum "corpo humano", lado em grupos e substituição de nomes errados: não estavam no plano; saíram da
  revisão do resultado.

## Consequências

**Positivas**

- O associado consulta útero, ovários, tubas, mama e pelve feminina no mesmo atlas, com ficha, busca,
  navegação, endereço e "Apontar erro" iguais aos do masculino.
- Todas as 528 estruturas do feminino têm nome em português (no masculino, 65 %).
- A mecânica de tradução e de substituição de nome serve depois ao masculino.

**Negativas / riscos**

- **Expectativa:** "Feminino" pode ser lido como corpo inteiro. Mitigação: o rótulo do seletor diz o escopo e o
  aviso é fixo.
- **Nomes sem revisão prévia** em anatomia ginecológica e mamária: 280 nomes saem de tradução nossa. Mitigação:
  marca "em revisão", "Apontar erro", camada da APM e o `relatorio-feminino.json` como fila da área científica
  (P-103).
- **Mais uma fonte de terceiros** na área logada: a P-91 (parecer jurídico) passa a cobrir o HuBMAP e o Visible
  Human. A abertura do atlas a todos continua dependendo dela.
- **A imagem cresce** com os ativos do segundo corpo (números em `docs/ATLAS.md`).
- **Dois corpos de pessoas diferentes:** a mesma estrutura tem forma e posição diferentes em cada um, e o
  endereço de uma estrutura vale para um corpo só.

## Fora desta decisão

Corpo feminino completo (não há fonte aberta; modelo comercial depende de parecer jurídico e muda a regra de
só usar dados abertos); o cérebro do conjunto (Allen); corrigir os nomes errados e traduzir os 382 nomes só em
inglês do masculino; imagens de exame e quiz.
