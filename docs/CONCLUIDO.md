# Concluído — Minha APM

Registro do que já foi feito, do mais recente para o mais antigo. Cada entrada diz o quê, onde
está e qual a evidência. Itens que saem de [PENDENCIAS.md](PENDENCIAS.md) entram aqui com a
data de conclusão e o ID original.

## 📍 Ponto de parada — 2026-10-19

| Repositório | Commit | Entrega |
|---|---|---|
| area_associado | `0607974` | Estrutura inicial (RP OIDC, sessão, auditoria, banco base) |
| area_associado | `1ab497b` | Fase 0 — requisitos, ADRs 0001–0014, pendências e concluídos |
| area_associado | `55674bd` | Fase 1 — fundação da Minha APM |
| area_associado | `061d7dc` | Fase 2a — perfil, e-mail por código, foto, carteirinha, ADRs 0015–0016 |
| mcp_hub | `365a531`..`8bb3c43` | Fase 2b — escrita cercada no CRM e as 4 ferramentas da Minha APM (7 commits) |
| area_associado | `fe97d8f` + docs | Fase 2b na área — contrato, 409 do endereço, UF, `check_hub` |
| area_associado | `141326b` | Domínio `minha.apm.org.br` e ambiente de construção público (Fases 1, 2a e 2b no ar) |
| area_associado | este commit | Entrada pelo Login APM (`AUTH_MODE=oidc`), fim do login de construção, faixa de dados de demonstração |

**Estado verificado:** área com 144 testes de backend (MySQL real) e 44 de front; hub com 156
testes, migrações 000–005 ensaiadas em MySQL 8.4 e ponta a ponta hub + área sem Dataverse.
Nenhum CPF gravado; na trilha de escrita do hub, nenhum valor em claro.

**No ar:** `https://minha.apm.org.br`, entrada pelo Login APM; hub e SMTP ainda simulados (faixa
de demonstração para todo logado).

**Ainda não feito:** implantação do hub novo (P-02); credencial e papel de
escrita no CRM (P-05); mapear flows de `contact` antes de liberar a escrita (P-29); SMTP real
(P-27). Próximo passo e responsáveis em [PENDENCIAS.md](PENDENCIAS.md), seção "Onde paramos".

---

## 2026-12-18 — Deploy `43b687a6`: troca de corpo que mantém a seleção no ar (ADR-0032)

A pedido do William. Commit `43b687a` (`feat(atlas)`) enviado ao GitHub (`214f349..43b687a`); antes dele, o
registro do deploy anterior (`214f349`, `docs`).

- **📦 `scripts/deploy.sh`:** imagem `43b687a6`, `atlas: 60 arquivos conferidos (70.5 MB)`, container `healthy`,
  smoke `db_check`, `check_oidc`, `csp_check` e `/health` público ok. Anterior: `13b34bcf` (rollback:
  `scripts/deploy.sh --rollback`).
- **Conferência:** `/health` 200, `/` 303, `/db-health` 403, `/area/atlas` sem sessão 303. O pedaço do atlas
  servido pela borda (`Atlas-DMgpq65p.js`) é o do build novo e traz o aviso da troca ("Sem correspondente no…").
  Nenhum erro no log depois da troca.
- **Flag `atlas_anatomia`:** relida depois do deploy, **`ligada = 1` desde 12:57 UTC de 18/12** (operador). O atlas,
  com os dois corpos, segue no menu de todos até ela ser desligada.
- **Não conferido:** a troca de corpo pela tela em produção e em aparelho real.
- **Não feito:** o serviço de jobs segue na imagem `13f92574`; `sql/018` segue pendente (P-90).

## 2026-12-18 — Atlas: trocar de corpo mantém o que estava selecionado (ADR-0032)

Pedido do William depois de testar o corpo feminino em produção: ter as duas opções de corpo sem retirar o que já
está selecionado. Perguntado entre manter a seleção na troca ou mostrar os dois corpos ao mesmo tempo, escolheu a
primeira. **Feito e testado; commit, push e deploy feitos no mesmo dia, a pedido** (entrada acima).

- **🎨 Vitrine — `frontend/src/atlas/correspondencia.ts` (novo) e `pages/Atlas.tsx`:** ao trocar pelo seletor, o
  outro corpo abre com os sistemas correspondentes aos que estavam ligados (ossos → ossos e joelhos; artérias e
  veias ↔ vasos; urinário e genital ↔ os dois do feminino; glândulas ↔ baço e timo; os de mesmo identificador,
  direto); o que só um corpo tem (músculos; mamas, placenta) volta como estava na última vez naquele corpo, nesta
  visita; a estrutura aberta continua aberta quando o identificador existe nos dois (111 existem). O que não pôde
  acompanhar é dito sob o seletor e a leitores de tela. Quem não mexeu em nada abre o outro corpo no padrão dele.
  O rádio marca na hora e a tela mostra "Carregando" enquanto o índice do outro corpo chega.
- **🛡️ Sentinela — revisão:** o destino da troca é um endereço comum no fragmento (não vai ao servidor); a
  lembrança por corpo fica só na memória da página (nada em `localStorage`); `atlas_corpo_trocar` continua levando
  só o corpo de destino (testado: nem sistema nem estrutura); nenhuma chamada nova; `csp_check` conforme.
- **Documentos:** ADR-0032 (muda só o item 7 da ADR-0031) e índice das ADRs; `docs/ATLAS.md` §4; `CLAUDE.md`.

| Verificação | Resultado |
|---|---|
| `tsc -b`, ESLint | sem erro |
| Vitest | **435 passaram** (12 novos: 10 da regra em `correspondencia.test.ts`, com os sistemas reais dos dois corpos; 2 da página: troca com seleção e ida e volta) |
| Build `area-associado-teste:build` | ok; pedaço do atlas 701,46 kB (178,31 kB comprimido) |
| e2e do atlas (1440 / 390 / 360), flag ligada, MySQL com 000–021 | **12 passaram**, 3 pulados: volta ao masculino com `#s=esqueleto,urogenital` e o aviso de "Mamas" e do útero; fêmur aberto no masculino continua aberto no feminino (`#c=f&e=FMA24475&s=esqueleto,reprodutor,mama,urinario,joelho`); três trocas registradas só com o corpo |

- **Do teste, não da tela:** o cenário do endereço com o corpo feminino estourou os 30 s padrão uma vez no 360 px
  (três cargas completas do atlas com o host carregado); ganhou prazo de 90 s e passou em 28,5 s.
- **Não rodado de novo:** e2e completo com a flag desligada e pytest (nada do servidor mudou).
- **Não conferido:** a troca em aparelho real.

## 2026-12-18 — Deploy `13b34bcf`: corpo feminino do atlas no ar (ADR-0031), com a `sql/021` aplicada

A pedido do William. Cinco commits enviados ao GitHub (`c8c2cfb..13b34bc`): `dfe84d5` (medição de saída), `77155b6`
(fonte e pipeline), `1702ae7` (`sql/021`, API e uso), `bba94ff` (página), `13b34bc` (documentos).

- **🗄️ `sql/021_atlas_apontamento_corpo.sql` aplicada pelo operador antes do deploy.** Conferido em produção, só com
  o usuário da aplicação: `atlas_apontamento` com 10 colunas, `estrutura_id varchar(16)`, `corpo char(1)` padrão
  `m`; `schema_migrations` com a `021` e o sha256 `64965a9d…b80886`.
- **📦 `scripts/deploy.sh`:** imagem `13b34bcf` (522 MB), `atlas: 60 arquivos conferidos (70.5 MB)` antes e dentro
  do build, container `healthy`, smoke `db_check`, `check_oidc`, `csp_check` e `/health` público ok. Anterior:
  `fbd2f7e1` (rollback: `scripts/deploy.sh --rollback`).
- **Conferência:** `/health` 200, `/` 303, `/db-health` 403, `/area/atlas` sem sessão 303. Manifesto público na
  versão 3, com os dois corpos (masculino 13 sistemas; feminino 14, abrindo com ossos, sistema genital e mamas);
  `indice-fem.json` e `fem-reprodutor-leve.glb` baixados pela borda com o tamanho e o sha256 do manifesto.
  `db_check` no container novo: conforme, 27 tabelas, migrações até a 021 (a 018 segue pendente). Nenhum erro no
  log depois da troca.
- **Flag `atlas_anatomia`:** relida antes e depois do deploy, **`ligada = 1` desde 12:57 UTC de 18/12** (operador;
  janela de teste). O deploy não a altera. **Com ela ligada, o corpo feminino está no ar para todos os
  associados**, com nomes traduzidos ainda sem revisão (P-103) e antes do parecer sobre a fonte (P-91): ela volta a
  `0` ao fim da janela.
- **Não conferido:** a tela em produção e em aparelho real (roteiro em `docs/ATLAS.md` §4; iPhone com todos os
  sistemas do feminino ligados). É o que resta da P-104.
- **Não feito:** o serviço de jobs segue na imagem `13f92574`; `sql/018` segue pendente (P-90).

## 2026-12-18 — Atlas de anatomia: corpo feminino parcial construído e testado (ADR-0031, `sql/021`; fora das ondas)

Pedido do William em 18/12 ("não é possível escolher o sexo"). Levantada a fonte aberta e aprovado o plano no mesmo
dia: **corpo feminino parcial**, com aviso do que falta, como segundo corpo no mesmo atlas. **Commitado em 18/12, a
pedido do William, em quatro commits (fonte e pipeline; banco, API e uso; página; documentos), depois do commit da
medição de saída (entrada abaixo); push e deploy feitos no mesmo dia, a pedido, depois de o operador aplicar a
`sql/021`** (entrada acima). Abre a
P-102, a P-103 e a P-104; atualiza P-91, P-93, P-96 e P-101.

- **🔌 Integrador — fonte e pipeline (`ferramentas/atlas/`):** conjunto "3D Reference Organ Set for Female" v1.10 do
  HuBMAP (CC BY 4.0, DOI `10.48539/HBM637.DWBM.744`, feito a partir do Visible Human Female). O GLB de 375 MB fica
  fora do git (sha256 fixado, baixado por `preparar.py`); `crosswalk.csv` e a árvore de nós são versionados.
  `preparar.py --corpo f` monta **528 estruturas (666 peças) em 14 sistemas** e 91 grupos de navegação; ficam fora o
  cérebro (de outro atlas) e o linfonodo genérico. Identificador FMA ou UBERON, com 10 correções conferidas no
  Wikidata e no OLS (`conteudo/correcoes-hra.json`). **Nome em português em 100 %:** 129 da tabela de termos, 134
  pela ponte, 8 do Wikidata e **257 traduzidos por nós** e marcados "em revisão" (`conteudo/nomes-en-pt.json`: 236
  traduções e 44 substituições de nome errado da fonte). **Texto em 94,3 %** (166 em português, 50 traduzidos do
  inglês, 282 pelo grupo; 30 sem texto). `capturar_wikipedia.py --corpo f` aceita UBERON; a captura de 18/12 trouxe
  207 introduções em português e 93 em inglês, com 27 traduções novas versionadas. `converter.mjs --corpo f` gera
  28 malhas `fem-<sistema>-<nível>.glb` (leve 0,77 milhão de triângulos e 7,7 MB; detalhado 2,56 milhões e 24,9 MB),
  com teto por estrutura (36 mil no leve, 120 mil no detalhado; 2 estruturas no teto). Manifesto v3 com `corpos`.
  Os arquivos do masculino saíram **com os mesmos sha256** de antes. Relatórios: `relatorio-feminino.json` (fila da
  área científica) e `relatorio-malhas-fem.json`.
- **🗄️ Atlas — `sql/021_atlas_apontamento_corpo.sql`** (sha256 `64965a9d…b80886`): `estrutura_id` passa a aceitar
  UBERON, entra `corpo CHAR(1) NOT NULL DEFAULT 'm'` com CHECK; continua só INSERT, nenhum GRANT. Ensaiada em MySQL
  8.4 descartável com 000–021; reaplicar falha com 3821, sem dano. Comando do operador em
  `docs/PROVISIONAMENTO.md` §2.12.
- **⚙️ Maestro — API e uso:** `POST /api/v1/atlas/apontamentos` com `corpo` (padrão `m`); o limite de 1 por estrutura
  e tipo em 24 h passa a considerar o corpo; sem a `sql/021` a rota responde 503 `recurso_indisponivel` e nada é
  gravado. `app/uso.py`: `corpo` nas ações do atlas e ação nova `atlas_corpo_trocar` (só o corpo de destino).
  Exportação do titular e `scripts/atlas_apontamentos.sql` com o corpo. OpenAPI regenerado.
- **🎨 Vitrine — página:** seletor "Corpo" no alto ("Masculino (corpo inteiro)" / "Feminino (órgãos, mama, pelve e
  coluna)"), aviso fixo do que falta no feminino, troca anunciada a leitor de tela, atlas remontado por corpo, corpo
  no fragmento (`#c=f&e=…&s=…`; sem `c` = masculino), créditos por corpo, nota da placenta (fica ao lado do corpo na
  fonte), lado dito também nos grupos, cores dos sistemas novos em `tokens.css`. Índice e textos já baixados ficam
  guardados durante a visita.
- **🛡️ Sentinela — revisão:** CSP inalterada (`csp_check` conforme; e2e sem violação); nenhum host novo (HuBMAP e
  Visible Human como texto, licença por `creativecommons.org`, já na allowlist); corpo desconhecido no endereço cai
  no masculino; nenhum evento leva a estrutura consultada (o e2e confere FMA, UBERON e o termo buscado); `db_check`
  conforme com 28 tabelas, sem UPDATE novo.
- **📦 Estivador — empacotamento:** `conferir-atlas` e o build exigem os dois corpos (`atlas-esperado.json` v3,
  60 arquivos, 70,5 MB); a imagem de conferência tem 522 MB (a de produção, só com o masculino, 461 MB).

**Desvios do plano aprovado** (ADR-0031, seção própria): 14 sistemas, não 13 (joelho e vasos próprios); a tabela de
termos entra antes do Wikidata na ordem dos nomes; `corpo` em todas as ações de uso do atlas, não só na medição;
árvore de nós do GLB versionada (`fontes/malhas-fem.json`), para o pipeline de dados rodar sem o arquivo de 375 MB;
CHECK a mais na `sql/021`; seletor no alto da página e troca por remontagem; raiz comum "corpo humano"; lado também
em grupos; substituição de nomes errados da fonte, além da tradução; `atlas-esperado.json`, `conferir-atlas.mjs` e
`ativos.test.ts` entraram no commit da página, não no do pipeline, para cada commit construir sozinho.

| Verificação | Resultado |
|---|---|
| `sha256sum -c fontes/SHA256SUMS`; duas execuções do pipeline | sem divergência; mesmos sha256 nas duas |
| pytest completo com MySQL 8.4 (000–021) | **822 passaram** (50 do pipeline em `tests/test_atlas_pipeline.py`) |
| `tsc -b`, ESLint | sem erro |
| Vitest | **423 passaram**; `ativos.test.ts` passou a rodar os validadores da página contra os ativos dos **dois** corpos |
| Build `area-associado-teste:build` (roda `npm run check` e `conferir-atlas`) | ok, `atlas: 60 arquivos conferidos (70.5 MB)`; pedaço do atlas 698,97 kB (177,47 kB comprimido) |
| `scripts.csp_check`, `scripts.db_check` no container de teste | conformes |
| e2e do atlas (Playwright + axe, stub, 1440 / 390 / 360), flag ligada | **12 passaram**, 3 pulados: troca de corpo, busca "utero", trilha, isolar, toque no modelo, "Apontar erro" com `corpo: 'f'` gravado, créditos, endereço `#c=f…` reabrindo no mesmo ponto, volta ao masculino, sem violação de CSP nem do axe |
| e2e completo, flag desligada | **52 passaram**, 23 pulados, nenhuma falha |

- **Defeito achado pelo e2e e corrigido antes da entrega:** a linha de crédito de `termos-pt-fem.json` tinha 162
  caracteres e a página aceita 160; a página recusava o corpo feminino inteiro. Texto encurtado, tetos de crédito
  conferidos pelo pipeline (`conferir_creditos`) e `ativos.test.ts` estendido aos dois corpos (só cobria o masculino).
- **Duas falhas que eram do teste, não da tela:** (1) nos celulares o axe acusava `target-size` numa caixa de sistema
  porque o botão do menu que acompanha a rolagem (ADR-0030) a cobria pela metade na posição em que a auditoria caía;
  acontece nos dois corpos; a auditoria do atlas passou a rodar com a página no topo e o achado foi para a P-101.
  (2) `check()` na caixa de um sistema lia o estado antes de a navegação assentar (a caixa reflete o endereço);
  trocado por `click()` e espera do estado.
- **Não conferido:** aparelho real (iPhone com todos os sistemas do feminino ligados) e a tela em produção; ficam
  para a janela de teste da P-104. As traduções de nomes não passaram por revisão da área científica (P-103).
- **Achado que fica para depois (P-102):** 22 nomes errados da tabela de termos e marcas de edição da Wikipédia
  ("[carece de fontes]?") estão também no corpo masculino em produção; não foram mexidos para os arquivos dele não
  mudarem nesta entrega.

## 2026-12-18 — Atlas: janela de teste de 18/12 e medição de saída (P-99)

**Janela de teste (flag ligada pelo operador às 12:57 UTC; deploys `ab14670e` e, a partir de 13:54 UTC,
`fbd2f7e1`).** Lido em produção, só com o usuário da aplicação:

- **A gravação funciona:** 6 linhas `atlas_medicao` de um contato, nenhuma recusa de `POST /api/v1/uso` no log
  desde o deploy. É a confirmação em produção da correção de `6ea994a`.
- **Computador (12:58 UTC):** 1 sistema no detalhado, 317 mil triângulos, 60 quadros/s, primeira imagem em 204 ms.
- **Celular, quatro visitas sem fluidez (13:11 a 13:58 UTC):** 1 sistema, 317 mil triângulos; a medição saiu com
  menos de 1 s de arrasto (página fora da tela).
- **iPhone (14:06 UTC):** 2 sistemas no detalhado, 757 mil triângulos, **60 quadros/s**, primeira imagem em 272 ms,
  acabamento com brilho, nenhuma perda de contexto. A medição saiu **antes** de os outros 10 sistemas serem ligados
  (14:06:55 a 14:07:26). Com os 12 ligados houve uma seleção pelo modelo às 14:07:41 e nenhuma recarga de página
  registrada, mas não há número de fluidez nem de memória para esse estado.

**Causa de o número com tudo ligado não ter saído (defeito de desenho meu, da prova de conceito):** uma única
medição por visita, enviada nos primeiros 3 s de arrasto. No uso natural isso acontece antes de ligar os outros
sistemas.

**Correção (fast-path da Vitrine; só `frontend/src/atlas` e a página, sem tocar `frontend/src/api/`, catálogo de
uso, backend ou CSP). Feita e testada; o deploy tem entrada própria.**

- `frontend/src/atlas/medicao.ts` (novo, com `medicao.test.ts`): `cabeMedicao` e `qpsDesde`. Ao sair da página
  (aba oculta ou fechada, troca de rota), sai outra `atlas_medicao` quando a cena tem mais triângulos do que na
  última enviada, ou uma perda de contexto que ela ainda não contou; até 4 por visita. Na linha de saída, `qps` é a
  fluidez do trecho desde a medição anterior.
- `frontend/src/atlas/cena.ts`: `fluidez()` devolve também os quadros contados.
- `frontend/src/pages/Atlas.tsx`: `enviarMedicao(aoSair)` no lugar do sinal de "já enviada".
- Mesmas chaves do catálogo (`app/uso.py` inalterado). Linhas da mesma visita: mesmo `contact_id` e mesmo
  `ms_primeiro_quadro`; a última é o estado final. `docs/ATLAS.md` §5 e a linha 50 da tabela de eventos do
  `REQUISITOS` atualizadas. A ADR-0028 falava em "uma ação por visita"; o que ela protege (só números do aparelho,
  nada do que foi consultado) não muda.

| Verificação | Resultado |
|---|---|
| `tsc -b`, ESLint | sem erro |
| Vitest | 380 passaram (36 arquivos); novos: 8 de `medicao.test.ts` e 2 da página (o que é ligado depois da primeira medição fica registrado uma vez, com a fluidez do trecho; perda de contexto depois da primeira medição é contada ao sair) |
| Build `area-associado-teste:build` | ok (`atlas: 29 arquivos conferidos`) |
| e2e do atlas (1440 / 390 / 360), flag ligada | 6 passaram, 3 pulados; o cenário liga mais um sistema depois da primeira medição, tira a página da tela e exige a segunda linha com 3 sistemas, mais triângulos e o mesmo `ms_primeiro_quadro`; no banco de teste, pares 2 sistemas/734 mil → 3 sistemas/782 mil; nenhuma recusa da rota de uso, nenhuma violação de CSP |

- **Não conferido:** o envio de saída num iPhone real (o Safari pode encerrar a aba sem avisar a página quando falta
  memória; nesse caso nenhuma linha sai, e o sinal é a recarga). Fica para a janela depois do deploy (P-99).
- **Correção de registro:** a entrada "Celular sem barra inferior", abaixo, dizia que o e2e roda em 1440 / 768 / 390;
  os tamanhos são 1440, 390 e 360.

## 2026-12-18 — Deploy `fbd2f7e1`: celular sem barra inferior no ar (ADR-0030)

A pedido do William. Commit `fbd2f7e` (`feat(shell)`) enviado ao GitHub (`f4662d3..fbd2f7e`).

- **📦 `scripts/deploy.sh`:** imagem `fbd2f7e1`, container `healthy`, smoke `db_check`, `check_oidc`, `csp_check`
  e `/health` público ok. O build reaproveitou as camadas do build de conferência feito minutos antes sobre a
  mesma árvore (Vitest 370, `atlas: 29 arquivos conferidos`). Anterior: `ab14670e` (rollback:
  `scripts/deploy.sh --rollback`).
- **Conferência:** `/health` 200, `/` 303, `/db-health` 403, `/area` sem sessão 303, manifesto do atlas 200. No
  container em produção, o CSS servido não tem mais `.nav-inferior` e tem `.menu-movel`; o JavaScript não tem
  mais a navegação "Atalhos". Nenhum erro no log depois da troca.
- **Flag `atlas_anatomia`:** relida antes e depois do deploy, **`ligada = 1` desde 12:57 UTC de 18/12** (ligada
  pelo operador; janela de teste da P-99). O deploy não a altera. Enquanto estiver ligada, o atlas está no menu de
  todos; a abertura depende da P-91, então ela volta a `0` ao fim da janela.
- **Atlas, de passagem:** com a flag ligada, a rota de uso gravou 4 `atlas_medicao` de um contato entre 12:58 e
  13:52 UTC. É a primeira evidência em produção de que a correção de `6ea994a` funciona; a leitura dos números
  fica para quando o William pedir (P-99).
- **Não conferido:** o menu num celular real (Safari do iPhone e Chrome do Android).
- **Não feito:** o serviço de jobs segue na imagem `13f92574`; `sql/018` segue pendente (P-90).

## 2026-12-18 — Celular sem barra inferior: a navegação é só o menu lateral (ADR-0030)

Pedido do William em 18/12: no celular a área tinha a barra inferior (estilo aplicativo) e o menu lateral ao
mesmo tempo; fica só o menu lateral. **Feito e testado; o deploy tem entrada própria.** Fast-path da Vitrine: só `frontend/src/{shell,styles,rotas.ts}`, testes e documentos; nada em
`frontend/src/api/`, sessão, CSRF, dependências, backend, banco ou CSP.

- **🎨 O que mudou (< 900 px):** `NavInferior.tsx` removido, com `rotuloInferior` e `ORDEM_INFERIOR` de
  `rotas.ts` e o CSS `.nav-inferior*`. O botão do menu saiu do `Cabecalho` para o `AppShell` (`.menu-movel`,
  44×44 px, `position: sticky` a 12 px do topo, fundo próprio em `tokens.css`): fica no canto onde o mockup o
  desenha e acompanha a rolagem, porque o cabeçalho não é fixo (DIV-43) e ele passou a ser o único caminho até o
  menu. Reservas da base: fim da página 150 → 96 px, botão da Central 92 → 16 px, toast 156 → 80 px,
  `scroll-padding-bottom` 156 → 80 px. Acima de 900 px nada muda.
- **Defeito achado e corrigido antes de fechar:** a primeira versão reservava o topo com `scroll-padding-top` no
  documento; com a página rolada, abrir o menu levava a página ao topo (o foco ia para um elemento preso ao topo
  da janela). Trocado por `scroll-margin-top` nos controles de `.conteudo`; o e2e passou a exigir `scrollY`
  inalterado ao abrir e ao fechar o menu.
- **Documentos:** ADR-0030 (nova); DIV-50 no levantamento (spec v2 §3.1 × área sem barra) e TI-60 anotada;
  `REQUISITOS` (RF-SH-06 retirado, RF-SH-13, RF-SH-16, RNF-10, mapa de rotas); nota em `SPEC-minha-apm.md`;
  `CLAUDE.md`; **P-101** aberta (avisar a agência, decidir o atalho da carteirinha, avaliar o botão flutuante).

| Verificação | Resultado |
|---|---|
| `tsc -b`, ESLint | sem erro |
| Vitest | 370 passaram (35 arquivos); `shell.test.tsx` confere: só as navegações "Menu principal" e "Menu principal (mobile)", nenhum `.nav-inferior`, botão do menu fora do `<header>` com `aria-controls="menu-mobile"` |
| Build `area-associado-teste:build` | ok (`npm run check`, `atlas: 29 arquivos conferidos`, OpenAPI em dia) |
| e2e completo (Playwright + axe, stub, 1440 / 390 / 360), flag `atlas_anatomia` ligada | 55 passaram, 14 pulados, nenhuma falha |
| e2e completo, flag desligada | 52 passaram, 17 pulados, nenhuma falha |
| e2e do shell no celular | botão 44×44 sem cobrir o título nem o chip do perfil; com a página rolada o botão fica a 12 px do topo; abrir e fechar o menu não altera a rolagem; navegação pelo drawer; foco nunca sob o botão do menu nem sob o da Central (WCAG 2.2, 2.4.11); alvos de 44 px no drawer; nenhuma `securitypolicyviolation` |

- **Não conferido:** em aparelho real (só Chromium do Playwright em 390 px); o `position: sticky` e o
  `env(safe-area-inset-top)` no Safari do iPhone ficam para depois do deploy.
- **Consequências registradas na ADR-0030:** a carteirinha passa de um para dois toques no celular (a spec pede
  um); o botão do menu cobre um círculo de 44 px do conteúdo ao rolar; diverge do mockup da agência.

## 2026-12-18 — Deploy `ab14670e`: correções da janela de teste do atlas no ar (fecha a P-100)

A pedido do William. Dois commits enviados ao GitHub (`647512d..ab14670`): `6ea994a` (`fix(uso)`, teto de chaves
de `detalhes` pelo catálogo) e `ab14670` (`fix(atlas)`, ponto de giro reancorado, dica de gestos, e2e).

- **Flag `atlas_anatomia`:** relida antes e depois do deploy, `ligada = 0` (desligada pelo operador em 17/12 às
  20:35 UTC).
- **📦 `scripts/deploy.sh`:** build completo (Vitest 370 em 35 arquivos, `atlas: 29 arquivos conferidos`, OpenAPI
  em dia), imagem `ab14670e`, container `healthy`, smoke `db_check`, `check_oidc`, `csp_check` e `/health`
  público ok. Anterior: `cc3e4e6c` (rollback: `scripts/deploy.sh --rollback`).
- **Conferência:** `/health` 200, `/` 303, `/db-health` 403, `/area/atlas` sem sessão 303, `POST /api/v1/uso` sem
  sessão 401, manifesto do atlas 200. Dentro do container em produção: `uso.DETALHES_CHAVES_UI_MAX` = 10 e a
  `atlas_medicao` com as 10 chaves é aceita pelo modelo da rota; o pedaço `Atlas-*.js` servido traz a dica de
  gestos. Nenhum erro no log depois da troca.
- **Não conferido em produção:** nenhuma medição foi gravada ainda com a correção (a flag está desligada) e o
  deslocamento com Command + arrasto não foi testado num Mac. Os dois ficam para a próxima janela (P-99).
- **Não feito:** o serviço de jobs segue na imagem `13f92574`; `sql/018` segue pendente (P-90).

## 2026-12-18 — Atlas v1: janela de teste de 17/12 e correção de dois defeitos (P-100)

**Janela de teste de 17/12 (flag ligada pelo operador de 20:24 a 20:35 UTC, deploy `cc3e4e6c`).** Conferido em
produção com o contato sintético: item no menu, ficha, busca e "Apontar erro". Uma linha em `atlas_apontamento`
(`FMA7148`, tipo `nome`, versão do conteúdo = sha do arquivo de nomes no ar), `POST /api/v1/atlas/apontamentos`
com 201, `atlas_erro_apontar` com o mesmo `request_id` e só o tipo; nenhum evento `atlas_*` com identificador de
estrutura. A janela achou dois defeitos, corrigidos e implantados em 18/12 (entrada acima).

- **⚙️ Maestro — medição recusada pela rota de uso (plano aprovado pelo William em 17/12).** `POST /api/v1/uso`
  aceitava no máximo 8 chaves em `detalhes` e a `atlas_medicao` da v1 leva 9 ou 10 quando há quadros por segundo
  (três segundos de arrasto). O servidor respondia 400 ao lote inteiro, sem sinal na tela: dois 400 em produção
  (20:25 e 20:32 UTC) e **a medição do iPhone com tudo ligado não foi gravada** (não é recuperável). Os testes
  não pegaram porque os de unidade validavam o catálogo direto, sem o modelo da rota, e o e2e não arrastava o
  modelo (a medição saía sem `qps`, com 8 chaves). Correção: o teto sai do catálogo
  (`uso.DETALHES_CHAVES_UI_MAX`, hoje 10; piso 8); `docs/api/openapi.json` regenerado (`maxProperties` 8 → 10).
  Testes novos em `tests/test_api.py`: toda ação de UI com todas as chaves do catálogo passa pelo modelo da
  rota, e a medição completa responde 202 com 1 gravado (os dois falham no código antigo).
- **🎨 Vitrine — deslocar a vista perdia o efeito com o uso (fast-path).** Relato do William: Command + arrasto
  parava de responder depois de um tempo. O controle de órbita mede o deslocamento e a aproximação pela
  distância até o ponto de giro, e esse ponto se descolava do modelo conforme a pessoa aproximava e girava.
  Simulação com o `OrbitControls` real (three 0.187.0, eventos sintéticos, 30 passeios de 60 ações): um arrasto
  de 200 px movia a superfície 23 px na mediana (9 de 13 passeios abaixo de 40 px) e, com a correção, pelo menos
  200 px em todos. Correção: `frontend/src/atlas/pivo.ts` (decisão da profundidade, sem three, com teste) e `cena.ts`
  reancoram o ponto de giro, a cada gesto (apertar e início de rolagem), na superfície sob o cursor; fora do
  modelo, na superfície mais próxima entre cinco pontos da tela; sem nenhuma, na distância ao centro do visível.
  A câmera não se mexe ao reancorar. Dica de gestos abaixo do modelo. **Não reproduzido num Mac:** falta o
  William conferir.
- **e2e do atlas:** arrasta o modelo até a medição sair (com `qps`, 9 chaves) e falha em qualquer recusa de
  `POST /api/v1/uso`; gestos de roda e de Command + arrasto têm de mudar a imagem sem selecionar nada.

| Verificação (18/12) | Resultado |
|---|---|
| pytest com MySQL 8.4 descartável (`sql/000`–`020`) | 732 passaram |
| Build `area-associado-teste:build` (Vitest, `tsc`, ESLint, ativos, OpenAPI) | ok; Vitest 370 em 35 arquivos |
| e2e do atlas, flag ligada, 3 tamanhos de tela | passou; 13 medições gravadas no banco de teste, 6 com `qps`, nenhum 400 |
| e2e completo, flag desligada | 52 passaram, 17 pulados |
| e2e completo, flag ligada | 54 passaram, 14 pulados, **1 falha** fora do atlas: `socket hang up` num GET de `/api/v1/sessao` em `privacidade.spec.ts` (container sem reinício nem falta de memória); o mesmo teste passou sozinho em seguida e na rodada com a flag desligada |
| `csp_check` no container de teste | conforme |

Duas falhas do próprio e2e novo, corrigidas antes desta tabela: a espera da medição era armada depois dos gestos
(no desenho por software a medição sai durante eles), e a primeira espera da página usava 5 s com o container
recém-criado (carga a frio; agora 30 s, como as outras).

## 2026-12-17 — P-99 (parcial): `sql/020` aplicada em produção

Feito pelo William (operador) em 17/12, depois do deploy `cc3e4e6c`. Da P-99 restam a janela de teste e a
medição do iPhone com todos os sistemas ligados.

- **🗄️ `sql/020_atlas_apontamento.sql` aplicada em produção.** sha256 conferido (`370b70ce…cc16`) e registrado
  em `schema_migrations`. `SHOW COLUMNS`: 9 colunas, de `id` a `request_id`. Nenhuma concessão cita a tabela
  (`grep -c atlas_apontamento` nos grants = 0): vale o `SELECT, INSERT` do schema, só INSERT para a aplicação.
- **`db_check` na imagem em produção:** `resultado : conforme`, 27 tabelas, migrações 001–017, 019 e 020 (a
  `sql/018` segue pendente, P-90).
- **Conferido em seguida com o usuário da aplicação (só leitura):** os dois índices (`contact_id, criado_em` e
  `estrutura_id, criado_em`) e os sete CHECK existem; a tabela está vazia; a flag `atlas_anatomia` segue em 0.
- **Não conferido:** nenhum apontamento foi gravado em produção; o caminho inteiro (201 e linha na tabela) só
  foi exercitado no e2e de 17/12 e fica para a janela de teste.

## 2026-12-17 — Deploy `cc3e4e6c`: v1 do atlas de anatomia no ar, com a flag desligada

A pedido do William. Os quatro commits da v1 (`99ebe27`, `4ca4c6e`, `6cb258a`, `cc3e4e6`) foram enviados ao
GitHub (`4132369..cc3e4e6`) e o deploy rodou em seguida.

- **Flag `atlas_anatomia`:** desligada pelo operador às 20:10:01 UTC, antes do deploy; relida na tabela antes e
  depois do deploy (`ligada = 0`). Com ela desligada o item não aparece no menu e a rota de apontamentos
  responde 404 `recurso_desligado` (comportamento conferido no e2e de 17/12, não em produção com sessão).
- **📦 `scripts/deploy.sh`:** conferência dos ativos no host (`atlas: 29 arquivos conferidos (37.6 MB)`), imagem
  `cc3e4e6c` (461 MB), container `healthy`, smoke `db_check` (conforme, 26 tabelas, migrações até a 019),
  `check_oidc`, `csp_check` e `/health` público ok. Anterior: `2168aa4c` (rollback:
  `scripts/deploy.sh --rollback`). O estágio Node veio do cache do build de conferência da mesma árvore
  (`npm run check` com 363 testes e `conferir-atlas` rodaram nele).
- **Conferência por fora:** `/health` 200, `/` 303, `/db-health` e `/auth-health` 403, `/area/atlas` sem sessão
  303, `POST /api/v1/atlas/apontamentos` sem sessão 401. `/static/spa/atlas/manifesto.json` 200, versão 2,
  `public, max-age=86400`, com os sha da geração de 17/12 (`indice` `32ed02722e7d0216`, `termos`
  `43f6e48a433d98d7`, `descricoes` `a072a9011840680a`), iguais aos dos arquivos dentro do container. Nenhum
  erro no log do container depois da troca.
- **Não feito:** `sql/020` não aplicada no momento do deploy (aplicada pelo operador logo depois, entrada
  acima); a v1 não foi vista com a flag ligada em produção nem medida em aparelho
  (P-99); o serviço de jobs não foi recriado e segue na imagem `13f92574`; `sql/018` segue pendente (P-90).

## 2026-12-17 — Atlas de anatomia: v1 construída e testada (ADR-0029, `sql/020`; fora das ondas)

Plano aprovado pelo William em 16/12, com três decisões: texto da Wikipédia em português e, na falta, do
artigo em inglês traduzido; atlas no menu lateral para todos; lista própria de erros apontados. **Commitada em
17/12, a pedido do William, em quatro commits (pipeline, apontamentos, tela, empacotamento e documentos); push e
deploy feitos no mesmo dia, a pedido** (entrada acima). Fecha a P-94 e a P-97 (entrada abaixo); abre a P-98 e a
P-99; atualiza P-91, P-92, P-93, P-95 e P-96.

- **🔌 Integrador — conteúdo e pipeline (`ferramentas/atlas/`):** `capturar_wikipedia.py` (biblioteca padrão,
  três hosts fixos, sem seguir redirecionamento) gravou em `fontes/` os artigos ligados a cada conceito pelo
  Wikidata e a introdução de 517 artigos em português e 191 em inglês, com `revid` e data; 164 trechos em
  inglês traduzidos uma vez e versionados em `conteudo/traducoes-en-pt.json`; camada de correções da APM em
  `conteudo/apm.json` (vazia). `preparar.py` passou a gerar a hierarquia de navegação (`indice.json` v2,
  1.545 conceitos), os apelidos na busca e `descricoes-pt.json` (CC BY-SA 4.0, atribuição dentro), e para se
  faltar tradução ou se um texto passar do que a página aceita. `relatorio-textos.json` é a fila da área
  científica. A página e o pipeline de todo dia não falam com a Wikipédia nem com o Wikidata.
- **🎨 Vitrine — tela:** ficha com português, latim, inglês, lado, apelidos, "Parte de" em trilha, "Tipo",
  "Contém", texto com a fonte e a origem do nome; regiões e classes selecionáveis; voo da câmera até a
  seleção (corte seco sem movimento permitido); raio X; cada sistema abre no leve e sobe sozinho para o
  detalhado dentro de um orçamento por aparelho; material com brilho que cai sozinho para o simples se o
  aparelho não aguentar; recriação da cena, uma vez, se o navegador perder o contexto gráfico; endereço da
  estrutura no fragmento (`/area/atlas#e=FMA…&s=…`), com voltar e recarregar; "Apontar erro" em diálogo;
  item no menu lateral depois de "Notícias e ciência". Saíram o painel de medição e o texto de prévia.
- **🛡️ Sentinela — revisão:** CSP inalterada (`csp_check` conforme, e2e sem violação); texto de terceiros
  sempre como texto; endereço do artigo montado pela página só com idioma e números; allowlist de links
  com `pt.wikipedia.org`, `en.wikipedia.org` e `creativecommons.org`; o fragmento é entrada não confiável
  (formato e existência conferidos) e não chega ao servidor; o e2e prova que nenhum pedido leva o
  identificador de uma estrutura; nada em `localStorage`.
- **🗄️ Atlas — `sql/020_atlas_apontamento.sql`** (sha256 `370b70ce…cc16`): tabela só INSERT para a aplicação,
  nenhum GRANT, CHECKs de formato e de CPF no comentário, índices por contato e por estrutura. Limite por
  contagem na transação, com a linha do associado travada (ADR-0020). Exportação do titular com
  `apontamentos_atlas`; `scripts/anonimizar_titular.sql` apaga o comentário e troca o dono;
  `scripts/retencao.sql` com o bloco B9 comentado (24 meses, proposta, P-98);
  `scripts/atlas_apontamentos.sql` para a área científica, sem identificar quem apontou.
- **⚙️ Maestro — API e uso:** `POST /api/v1/atlas/apontamentos` (sessão → CSRF → flag → limites; 201, 404
  `recurso_desligado`, 429 `limite_taxa` e `limite_negocio`, 503 sem a `sql/020`); quatro ações novas no
  catálogo (`atlas_estrutura_ver`, `atlas_buscar`, `atlas_sistema_alternar`, `atlas_erro_apontar`), que
  recusam qualquer `entidade_id` diferente de `/area/atlas`; `atlas_medicao` com `acabamento` e `perdas`;
  OpenAPI regenerado; REQUISITOS §8.
- **📦 Estivador:** `frontend/atlas-esperado.json` (manifesto versionado) e `scripts/conferir-atlas.mjs` no
  `npm run build`: a imagem não sai sem os ativos nem com ativos de outra geração; `scripts/deploy.sh`
  confere antes do build, gera se faltarem e aborta se a geração não reproduzir o versionado; passo a passo
  da regra de cache da Cloudflare em `docs/ATLAS.md` §7; `docs/PROVISIONAMENTO.md` §2.11.

**Defeitos achados pelos testes e corrigidos antes de fechar:** (1) **a página recusava o arquivo de textos
inteiro** com os dados reais: dois artigos têm introdução em lista de 13 linhas e o validador aceitava 12
(o e2e achou; os testes de unidade usavam amostra). Teto igualado em 24 nos dois lados, o pipeline para se
passar dele, e um teste novo roda os validadores da página contra os ativos gerados, no build; (2) melhora
de nível abortada removia da cena um sistema ainda ligado; (3) depois de recriar a cena, o destaque da
seleção não era reaplicado; (4) classes de ontologia em inglês apareciam em "Tipo": a ficha só mostra as que
têm nome em português; (5) resto de tabela da fonte no fim de linha de um artigo ("maxilar.|"), limpo no
pipeline.

**Desvios do plano aprovado** (ADR-0029): a estrutura vai no fragmento do endereço e não no caminho (o
shell remontaria a cena a cada seleção, e o fragmento não chega ao servidor); o manifesto esperado fica em
`frontend/` e não em `ferramentas/atlas/` (que está fora do contexto do build); o nível `maximo` não foi
gerado e a comparação lado a lado não foi feita; a cobertura de texto saiu maior que a estimada (1.013
estruturas contra 951).

| Verificação (17/12) | Resultado |
|---|---|
| Pipeline | duas execuções com os mesmos sha256; execução completa com malhas reproduz o manifesto byte a byte; `sha256sum -c fontes/SHA256SUMS` sem falha; traduções pendentes: 0 |
| Texto descritivo | **1.013 de 1.658 estruturas (61,1 %)**: 641 do artigo em português, 107 do grupo, 239 traduzidos, 26 do grupo traduzidos; 645 sem texto; 648 artigos (484 pt, 164 en) |
| `pytest` com MySQL 8.4 real (000–020) | 730 coletados, rc=0, nenhum pulado; sem banco, rc=0; OpenAPI em dia |
| Front: `tsc -b`, ESLint, Vitest | limpos; 363 testes em 34 arquivos |
| Build da imagem (`DOCKER_BUILDKIT=0`, tag de teste) | ok, com os testes e a conferência dos ativos (29 arquivos, 37,6 MB). `index-….js` 255,3 kB (81,6 kB comprimido; teto da RNF-12: 250 kB comprimido); `Atlas-….js` 692,6 kB (175,5 kB comprimido), só na rota |
| Conferência dos ativos, ensaiada | sem a pasta, com arquivo alterado e com arquivo sobrando: sai com 1 e diz o que rodar; íntegra: 0 |
| `scripts.csp_check` e `scripts.db_check` no container de teste | `resultado : conforme` nos dois (28 tabelas, nenhum UPDATE novo) |
| e2e Playwright, flag **desligada** | 52 passaram, 17 pulados: a rota não existe, não aparece no menu, nenhum ativo é pedido |
| e2e Playwright, flag **ligada** | 55 passaram, 14 pulados; 0 CSP, 0 axe; `e2e/atlas.spec.ts` nos 3 viewports: item no menu depois de "Notícias e ciência", leve → detalhado com `?v=` e `immutable`, ficha do fêmur com texto e link para a revisão do artigo, trilha → "Coxa" → voltar, isolar, "Apontar erro" (201 com linha no banco de teste e a versão do conteúdo; repetição 429 escrita no diálogo), endereço por fragmento reabre no mesmo ponto e fragmento adulterado é ignorado com aviso, nenhum pedido com o identificador da estrutura, medição recebida (202) |
| Conferência visual | capturas do e2e: esqueleto com o material novo, fêmur em destaque com o resto translúcido (raio X), ficha com texto e fonte, artérias sobre o esqueleto, no computador e no celular |

**Não verificado:** nada em aparelho real com a v1 (material com brilho, raio X e nível detalhado
automático só rodaram em WebGL por software); **iPhone com todos os sistemas ligados** segue sem número
(P-99); WebKit não roda neste host; a regra de cache da borda não foi criada (P-95). Limites conhecidos: 645
estruturas sem texto; traduções automáticas sem revisão humana; nomes de região em inglês na trilha "Parte
de"; só o corpo masculino (P-92, P-96).

## 2026-12-17 — P-97 e P-94 fechadas (atlas de anatomia)

- **P-97 — medir a prova de conceito em aparelho real.** Feito pelo William em 16/12, em produção, com a flag
  ligada na janela de medição: computador, primeira imagem em 343 ms e 60 quadros/s; Android no Wi-Fi, 812 ms
  e 89 quadros/s; Android na rede móvel, 7 sistemas no nível detalhado (1,36 milhão de triângulos) a 74
  quadros/s; iPhone no Wi-Fi, 966 ms e 29 quadros/s com 3 sistemas leves (hipótese: Modo Pouca Energia). As
  metas de carga e de tamanho da ADR-0028 saíram por decisão do William (ADR-0029): o critério passou a ser
  fluidez e estabilidade no aparelho. **O que não foi medido** (iPhone com todos os sistemas ligados) passou
  para a P-99, já com a v1.
- **P-94 — onde moram os ativos do atlas.** Decidido e feito na v1: continuam na imagem, agora conferidos
  no build contra `frontend/atlas-esperado.json`; `scripts/deploy.sh` gera quando faltam. Deploy e rollback
  seguem atômicos (ADR-0029, item 19).

## 2026-12-16 — Deploy `2168aa4c`: rodada 2 da Onda 3 e atlas de anatomia no ar

A pedido do William. Dois commits na `main`, enviados ao GitHub no mesmo dia junto com este registro:
`3350514` (rodada 2 da Onda 3, ADR-0027) e `2168aa4` (atlas de anatomia, ADR-0028). O primeiro foi conferido
isolado num worktree (pytest rc=0, OpenAPI em dia).

- **📦 `scripts/deploy.sh`:** imagem `2168aa4c` (461 MB, com os ativos do atlas), container `healthy`, smoke
  `db_check`, `check_oidc`, `csp_check` e `/health` público ok. Anterior: `13f92574` (rollback:
  `scripts/deploy.sh --rollback`).
- **Conferência por fora:** `/health` 200, `/` 303, `/db-health` 403, `/area/atlas` sem sessão 303 para o
  login. `/static/spa/atlas/manifesto.json` 200, com os mesmos sha gerados (13 sistemas). GLB com
  `immutable` e comprimido pela borda com Brotli (`esqueleto-leve.glb`: 669 kB no lugar de 1.130 kB).
- **Flag `atlas_anatomia`:** ligada pelo operador antes do deploy e desligada por ele às 16:22, cinco minutos
  antes de o deploy entrar (este registro dizia "ligada" sem ter sido conferido depois do deploy). Com ela
  ligada, a rota abre a qualquer associado logado que tenha o endereço; fora dos menus. Ligar só na janela
  de medição (P-97).
- **Não feito:** o serviço de jobs não foi recriado e segue na imagem `13f92574` (os jobs novos da rodada 2
  só existem na imagem nova); `sql/018` segue pendente (P-90).

## 2026-12-16 — P-97 (parcial): ativos do atlas gerados, `sql/019` aplicada e flag ligada em produção

Feito pelo William (operador) em 16/12, com a imagem `13f92574` no ar (sem o atlas). Da P-97 restam o
deploy e a medição.

- **📦 Ativos gerados neste host** (`npm ci`, `preparar.py`, `converter.mjs`): 1.658 estruturas, 1.081 nomes
  (65,2 %), leve 9,0 MB, detalhado 27,8 MB, 29 arquivos. Os sha do manifesto são os mesmos da imagem testada
  (`indice` `783696eb…`, `esqueleto-leve` `557bf47f…`): a geração é determinística, como previsto.
- **🗄️ `sql/019_atlas_anatomia.sql` aplicada em produção.** sha256 conferido (`9fea0a1a…3e82`) e registrado
  em `schema_migrations`. `db_check` na imagem em produção: `resultado : conforme`, 26 tabelas, migrações
  001–017 e 019 (a `sql/018` segue pendente, P-90; uma não depende da outra).
- **Flag `atlas_anatomia` ligada** (conferido na tabela: `ligada = 1`). **Sem efeito por enquanto:** a
  imagem `13f92574` não conhece a flag nem tem a rota; `/static/spa/atlas/manifesto.json` em produção
  responde 404. Quando o deploy entrar, a rota abre na hora para quem tiver o endereço.

## 2026-12-16 — Atlas de anatomia 3D: prova de conceito (ADR-0028, `sql/019`; fora das ondas)

Ideia do William (EasyAnat como referência); plano aprovado por ele em 16/12, com três decisões: v1 = modelo
3D com busca, nomes em português como rascunho com aviso, prova de conceito antes. **Commit em 16/12, a pedido do William; deploy a seguir.**
A `sql/019` foi aplicada no mesmo dia (entrada acima). Não fecha pendência: abre P-91 a P-97.

- **🔌 Integrador — fontes e pipeline (`ferramentas/atlas/`, fora da imagem):** captura datada das fontes com
  sha256 e o texto de cada licença (`fontes/FONTES.md`): BodyParts3D 4.0 (CC BY 4.0), tabela de termos TA2 do
  Z-Anatomy (CC BY-SA 4.0 na captura, commit fixado; nenhuma malha deles) e Wikidata (CC0) como ponte.
  `preparar.py` confere os resumos, baixa o zip de malhas com sha fixado, escolhe o conceito mais específico
  de cada elemento, classifica em 12 sistemas e junta os nomes; `converter.mjs` solda, simplifica e quantiza,
  e grava um GLB por sistema em dois níveis, com manifesto de tamanho e sha256. Saída determinística.
- **🎨 Vitrine — página `/area/atlas`:** `three` 0.187.0 só em `src/atlas/cena.ts` (pedaço lazy); modelo com
  redesenho sob demanda, seleção por toque, isolar, ocultar, enquadrar; busca sem acento, lista por sistema,
  ficha com português, latim, inglês, lado e a origem do nome; botões para girar e aproximar (tudo o que o
  modelo faz também se faz por teclado); sem WebGL 2 ou com perda de contexto, a consulta por texto continua.
  Aviso fixo de prévia e de nomes em revisão; "Créditos e licenças" com as duas atribuições. Rota fora dos
  menus (`foraDoMenu`).
- **🛡️ Sentinela — revisão:** CSP inalterada (GLB sem textura nem compressão, sem WASM, sem `blob:`);
  ativos só da própria origem, sem cookie e sem seguir redirect, conferidos por tamanho e sha256 antes do
  uso; nome de arquivo do manifesto validado; endereços das licenças como texto (allowlist de links
  inalterada); a medição não leva nada do que foi consultado.
- **⚙️ Maestro — flag e analytics:** `atlas_anatomia` em `FLAGS_CONHECIDAS`, `ChaveFlag` e seed; ação
  `atlas_medicao` (origem `ui`, 8 chaves tipadas) no catálogo, em `AcaoUi` e no REQUISITOS §8; OpenAPI
  regenerado. Nenhum endpoint, nenhuma mudança no backend além dessas duas listas.
- **🗄️ Atlas — `sql/019_atlas_anatomia.sql`** (sha256 `9fea0a1a…3e82`): uma linha em `feature_flag`,
  desligada; sem tabela nem GRANT. Ensaiada em MySQL 8.4 descartável, 000→019, e reaplicada sem erro.
- **📦 Estivador:** `ferramentas/` fora do contexto do Docker; `.cache`, `node_modules` do pipeline e
  `frontend/public/atlas/` fora do git; `docs/ATLAS.md` (gerar, construir, ligar, ler a medição);
  `docs/PROVISIONAMENTO.md` §2.10.

**Defeitos achados pelos testes e corrigidos antes de fechar:** (1) a lista de sugestões da busca abria por
baixo do card seguinte (e2e); (2) a medição só saía ao trocar de página dentro da área ou depois de 3 s de
arrasto — quem fechasse a aba não deixaria dado nenhum; agora sai também ao ocultar ou fechar a aba, com
`keepalive` (conferido no banco de teste); (3) o nome acessível do botão "Ver as estruturas de…" saía
colado (Vitest); (4) dois testes de backend com a contagem de flags fixa.

| Verificação (16/12) | Resultado |
|---|---|
| Pipeline | 2.234 elementos → 1.658 estruturas em 13 sistemas (1 sem sistema). Leve: 842.682 triângulos, **9,0 MB** (gzip 5,8); detalhado: 2.819.840 triângulos, 27,8 MB (gzip 20,0). Origem: 6.681.030 triângulos |
| Nomes em português | **1.081 (65,2 %)** com nome próprio (227 pela ponte, 851 pelo nome, 3 Wikidata); 195 só do grupo; 382 só em inglês |
| `pytest` com MySQL 8.4 real (000–019) | 639 coletados, rc=0 (1 novo: payload de `atlas_medicao`) |
| Front: `tsc -b`, ESLint, Vitest | limpos; 293 testes em 30 arquivos (64 novos: índice 24, download 17, página 23) |
| Build da imagem (`DOCKER_BUILDKIT=0`, tag de teste) | ok, com `npm run check` e OpenAPI em dia. `index-….js` **237,6 kB** (limite 250); `Atlas-….js` 671,3 kB (169,1 kB com gzip), só na rota. Camada da SPA: 0,7 → 40,3 MB |
| `scripts.csp_check` e `scripts.db_check` no container de teste | `resultado : conforme` nos dois (27 tabelas) |
| e2e Playwright, flag **desligada** | 52 passaram, 14 pulados: `/area/atlas` dá "Página não encontrada" e nenhum ativo é pedido |
| e2e Playwright, flag **ligada** | 52 passaram, 14 pulados; 0 CSP, 0 axe; `e2e/atlas.spec.ts` nos 3 viewports: o modelo desenha (WebGL 2 por software), busca → ficha → isolar, sistema desligado é baixado sob demanda, GLB com `?v=` e `immutable`, medição recebida pelo servidor (202) |
| Conferência visual | capturas do e2e: esqueleto de frente e em pé, artérias sobre o esqueleto, fêmur isolado com a cor de seleção |

**Não verificado:** nada em aparelho real — primeira imagem em 4G, quadros por segundo e memória no iPhone
são justamente o que a prova quer medir (P-97); os números de carga do e2e são de máquina local com WebGL
por software e não valem como medida. WebKit não roda neste host. Compressão dos `.glb` na borda (P-95).
Limites conhecidos: só o corpo masculino; 34,8 % das estruturas sem nome próprio em português; nomes sem
revisão da área científica (P-92); os ativos não estão no git, então a imagem só leva o atlas se o pipeline
rodar antes do build (P-94).

## 2026-11-27 — P-87 (parcial): `sql/017` aplicada e vhost de P13 no porteiro

Feito pelo William (operador) em 27/11, com o deploy `13f92574` já no ar. Da P-87 resta só ligar
`perfil_preferencias`.

- **🗄️ `sql/017_perfil_privacidade.sql` aplicada em produção.** sha256 conferido (`8a1fbe09…4921`) e
  registrado em `schema_migrations`. `db_check`: `resultado : conforme`, 26 tabelas, migrações 001–017;
  `UPDATE` por coluna em `perfil_declarado` e `pergunta_perfil`, nenhum em `consentimento`,
  `consentimento_texto` e `titular_pedido`. Lido pela aplicação: prontidão `privacidade = True`;
  `perfil_preferencias` e `lgpd_consentimentos` desligadas (só `solicitacoes_crm` ligada).
- **📦 Vhost do porteiro:** `area_associado.conf` trocado pelo exemplo do repositório (cópia anterior em
  `area_associado.conf.bak-p13-20261127`); a diferença é só a zona `area_titular` e o
  `location ^~ /api/v1/perfil/dados/`. `nginx -t` ok, recarregado, log sem erro. Conferido de fora:
  `GET /health` 200, `GET /` 303, `/db-health` 403, `/api/v1/sessao` sem sessão 401 e o limite novo (6 `POST`
  seguidos em `/api/v1/perfil/dados/exportar` sem sessão: 401 ×4 e 429 ×2).
- **Correção de documento:** o comando de conferência `curl -sI …/health` devolve **405**, não 200 — `-I`
  manda `HEAD` e as rotas da aplicação só aceitam `GET` (já era assim antes do vhost novo). Trocado por
  `curl -s -o /dev/null -w '%{http_code}\n'` em `docs/CUTOVER.md`, `docs/OPERACAO.md` e na skill
  `nova-fase-minha-apm`.

## 2026-11-27 — Onda 3, rodada 2: RD Station em simulação e fila de ligações (ADR-0027, `sql/018`)

Plano apresentado e aprovado pelo William em 27/11 ("aprovado o plano"). Fecha a **P-88**. Absorve TI-53 e
TI-59. **Commit em 16/12, a pedido do William (o de 27/11, anotado aqui antes, não chegou a ser feito); a `sql/018` ainda não foi aplicada em produção** (P-90). Nada sai de
verdade: `RD_MODE` nasce `desligado` (P-46) e o SMTP de produção é simulado (P-27).

- **🔌 Integrador — contrato e cliente:** `docs/CONTRATO-RD.md` conferido na documentação oficial do RD em
  27/11 e contra o `totalpass`. `app/integracoes/rdstation.py` (token só em memória, URL fixa, sem redirect,
  corpo de resposta nunca logado, allowlist de campos, recusa de CPF) e `rdstation_stub.py`.
  `scripts/check_rd.py` (uma leitura inócua; não imprime segredo).
- **Ajuste encontrado na etapa 1** (documentação × REQUISITOS §5.9, registrado nos dois e na ADR-0027): o
  `PATCH` de contato não aceita `cf_*` e tem teto de 24/dia por contato; não há descadastro pela API além de
  `available_for_mailing`, que é proibido; `account_info` saiu da documentação. Por isso os campos
  `cf_apm_*` vão no payload da conversão, a retirada da autorização vira `cf_apm_suprimir_ofertas` (em até
  um ciclo do job) e a conferência da conta é por `GET /platform/contacts/fields`.
- **🛡️ Sentinela — configuração:** `RD_MODE=desligado|real|stub` (`stub` só em development/test; `real`
  exige as três credenciais, só no `.env.jobs`), `RD_TIMEOUT`, `RD_TAGS`, `JOBS_INTERVALO_RD`,
  `JOBS_LIGACOES_HORA`.
- **🗄️ Atlas — `sql/018_rd_station.sql`** (sha256 `e016b555…20cb`): `rd_contato_sync` (uma linha por
  associado, `versao`, `UPDATE` por coluna) e motivo `preferencia` nos dois ENUMs de supressão. Ensaiada em
  MySQL 8.4 descartável, 000→018, e reaplicada sem erro. Allowlist do `db_check` e prontidão (`rd`).
  `scripts/anonimizar_titular.sql` passou a cobrir a tabela nova (comando montado na hora: funciona com ou
  sem a `sql/018`).
- **⚙️ Maestro — domínio:** supressão na produção da outbox, só no canal `rd` e só em oferta/engajamento:
  cancelamento aberto, oferta de parceiro sem autorização (`sem_consentimento`), frequência "só o essencial"
  (`preferencia`). Retirar a autorização ou pedir "só o essencial" suprime o pendente e marca a sincronia na
  mesma transação (RF-PE-12). Pedido de cancelamento aberto ou fechado também marca.
- **🔌 Integrador — jobs:** `enviar_rd` (canal `rd` → conversão `minha_apm_<gatilho>`; RD inativo =
  `suprimido: sem_credencial`, como antes), `sincronizar_rd` (estado do momento em `minha_apm_preferencias`;
  fecha só a versão lida; nunca desiste) e `entregar_fila_ligacoes` (diário, 8h, e-mail interno sem
  telefone; o item sai quando a solicitação fecha ou passa de 30 dias). O `enviar_comunicacao` deixou de ler
  o canal `rd`.

| Verificação (27/11) | Resultado |
|---|---|
| `pytest` com MySQL 8.4 real (000–018, credencial administrativa do banco descartável) | 638 coletados, rc=0 (48 novos: 32 unidades + 16 integrações) |
| Front: `tsc -b`, ESLint, Vitest | sem mudança de tela nesta rodada; 229 testes, limpos |
| OpenAPI | em dia (nenhuma rota nova) |

Não verificado: build da imagem e e2e (nenhuma tela nem rota mudou); o RD real — tudo foi contra o
simulado; o envio do e-mail da fila por SMTP real. Limites conhecidos: os identificadores de conversão e a
lista de "oferta de parceiro" são provisórios (P-46, P-54); se o RD trocar o refresh token a cada renovação,
o operador precisa atualizar o `.env.jobs` (o job avisa); `CENTRAL_EMAIL` está vazio em produção.

## 2026-11-27 — Deploy da rodada 1 da Onda 3 (`13f92574`)

Pedido do William em 27/11 ("pode implantar"). `scripts/deploy.sh`: build, `healthy`, smokes `db_check`,
`check_oidc`, `csp_check` e `/health` público ok; anterior `b4783bdf` (rollback: `scripts/deploy.sh
--rollback`). Serviço de jobs recriado na mesma imagem, `modo=APLICAR`, primeiras execuções `ok`. Flags
`perfil_preferencias` e `lgpd_consentimentos` desligadas e `sql/017` ainda não aplicada (P-87): na tela só
mudou a tipografia para `rem`, idêntica no tamanho padrão. `POST /api/v1/perfil/dados/exportar` sem sessão
responde 401.

## 2026-11-19 — Onda 3, rodada 1: P13 Perfil e privacidade (ADR-0025, ADR-0026, `sql/017`)

Pedido do William em 19/11 ("vamos começar a Onda 3"), plano aprovado no mesmo dia. Decisões dele: DEC-06
anonimizar, DEC-26 tratamento como campo do perfil com padrão neutro, DEC-27 tamanho de fonte no servidor,
recorte = núcleo de P13 (TI-25, 26, 27, 28, 64, 90). Commit em 27/11 (este commit), por cima do `b4783bd`
(logo sem o selo). **Sem deploy; a `sql/017` não foi aplicada em produção** (P-87). Tudo nasce atrás de `perfil_preferencias` (nova) e `lgpd_consentimentos`,
desligadas.

- **🗄️ Atlas — `sql/017_perfil_privacidade.sql`** (sha256 `8a1fbe09…4921`): `consentimento_texto` e
  `consentimento` (append-only, `vw_consentimento_atual`, chave estrangeira para a versão do texto),
  `perfil_declarado` e `pergunta_perfil` (`UPDATE` por coluna), `titular_pedido` (sem `UPDATE` para a
  aplicação), `associado.anonimizado_em`, flag `perfil_preferencias`, textos `v0` provisórios. Allowlist do
  `db_check` com as duas tabelas mutáveis. Ensaiada em MySQL 8.4 descartável, 000→017 em ordem; reaplicação
  falha só no `ALTER` final, sem efeito.
- **⚙️ Maestro + 🛡️ Sentinela — domínio e API:** `app/dominio/preferencias.py`, `consentimento.py`,
  `titular.py`, `agregacao.py`; `app/api/v1/privacidade.py` com `GET|PUT /perfil/preferencias`,
  `GET /perfil/pergunta`, `POST /perfil/pergunta/{chave}`, `GET|PUT /perfil/consentimentos`,
  `GET /perfil/dados/pedidos`, `POST /perfil/dados/exportar` e `/perfil/dados/exclusao`. Ordem: sessão → CSRF
  → flag (404) → step-up (403) → prontidão (503) → limite. Exportação 1 a cada 7 dias contada no banco,
  `no-store`, registrada como `acesso_dado_pessoal` (TI-90). Exclusão = pedido com protocolo + solicitação
  `exclusao_dados`; a aplicação não anonimiza. `GET /sessao` ganhou `preferencias` e `recursos.privacidade`.
  Ações novas: `dados_exportar`, `exclusao_pedir`. OpenAPI regenerado.
- **Operador — `scripts/anonimizar_titular.sql`:** troca o `contact_id` por um identificador novo em 17
  tabelas, apaga o conteúdo pessoal, conclui a solicitação e fecha o pedido, numa transação, sem `DELETE`;
  recusa pedido fechado ou cancelado. Ensaiado pelo teste de integração e pelo cliente `mysql` com `SOURCE`.
  `scripts/retencao.sql` (conferência + purgas comentadas) e `docs/RETENCAO.md` (TI-28).
- **🎨 Vitrine:** "Perfil e privacidade" (`PerfilPrivacidade.tsx`): Complete seu perfil (`PerguntaPerfil`, uma
  pergunta por visita), Sobre você, Tamanho do texto (`ControleFonte`), Autorizações com histórico, Seus dados
  (baixar e pedir exclusão com `Dialogo` e palavra de confirmação). Todo `font-size` da SPA em `rem` (102
  declarações); `data-fonte` no `<html>`; saudação com o tratamento escolhido.
- **📦 Estivador:** zona `area_titular` e `location ^~ /api/v1/perfil/dados/` no exemplo do vhost;
  `docs/PROVISIONAMENTO.md` §2.8.
- **Alinhamento ao REQUISITOS §9.1 feito durante a entrega:** frequência `normal`/`minima`, canal preferido
  único, slug `consultorio_proprio`, origem `perfil` no consentimento. Diferenças mantidas e registradas no
  próprio REQUISITOS e na ADR-0026: flag própria, `PUT` nos consentimentos, rotas sob `/perfil/dados/`.

| Verificação (19/11) | Resultado |
|---|---|
| `pytest` com MySQL 8.4 real (000–017, credencial administrativa do banco descartável) | 590 coletados, rc=0 (51 novos: 38 unidades + 13 integrações, incluindo grants, CHECKs e o script de anonimização) |
| Front: `tsc -b`, ESLint (`src` e `e2e`), Vitest | limpos; 229 testes em 27 arquivos (14 novos) |
| Build da imagem (`DOCKER_BUILDKIT=0`, com `npm run check` e conferência do OpenAPI) | ok |
| e2e Playwright, flags de P13 **ligadas** no banco de teste | 52 passaram, 8 pulados; 0 CSP, 0 axe; `e2e/privacidade.spec.ts` nos 3 viewports, com o texto em 125 % sem rolagem horizontal |
| e2e Playwright, flags **desligadas** | 49 passaram, 11 pulados: perfil de sempre, rotas de P13 em 404 `recurso_desligado` |
| Reverificação em 27/11, por cima do `b4783bd` (antes do commit) | `pytest` com MySQL 8.4 (000–017): 590, rc=0; OpenAPI em dia; `tsc`, ESLint limpos; Vitest 229. e2e não refeito nesta base (o `b4783bd` só mudou logo e páginas Jinja) |

Não verificado: nada em produção (sem deploy, `sql/017` não aplicada); WebKit/iPhone real; o vhost real do
porteiro (só o exemplo foi alterado). Limites conhecidos: a frequência e o consentimento de ofertas ainda não
mudam nenhum envio (P-88); textos `v0` sem validade jurídica (P-54); lista de temas provisória (P-86).

## 2026-11-19 — Virada da paridade com o App: jobs escrevendo no CRM (ADR-0024)

Pedido do William em 19/11 ("vamos concluir a virada"). Estado anterior: flag `solicitacoes_crm` ligada desde
o ensaio de 13/11, jobs em simulação.

- **Ensaio pela tela (13/11, William):** "Dúvida" aberta pela área → `CAS-286631-X8D7T1`, uma mensagem
  publicada na Timeline; bloqueio de mensagens pela Central escondeu a caixa de envio (coluna
  `pode_enviar_mensagem`); texto do bloqueio corrigido e implantado em `4e67e60f` (13/11 17:35, smokes ok).
- **Ensaio do Seguro Auto (19/11):** `ensaio_espelho criar --tipo seguro_carro` + `espelhar_solicitacoes`
  restrito ao contato sintético → `c13e3197-…` `enviada`, `sync=ok`, **oportunidade com produto**, par 0/1.
  `ensaio_espelho listar`: 5 registros, os dois da área (canal `minha_apm`) e os três do App (canal `app`).
- **Filas antes de ligar:** 2 pedidos na base (a dúvida do ensaio e o cancelado do contato antigo, que o
  espelho só retém); nenhuma mensagem pendente; 1 e-mail A04 pendente do contato de teste.
- **Virada (19/11 11:26 -03):** `.env.jobs` com `HUB_ESCRITA_HABILITADA=true` e `JOBS_APLICAR=1` (cópia do
  anterior em `.env.jobs.bak-20261119`); serviço de jobs recriado, `healthy`. Primeiras execuções em
  `modo=aplicar`, todas `ok` e `erros=0`: `sincronizar_solicitacoes` (lidos=5, gravados=1), `espelhar_solicitacoes`,
  `enviar_mensagens`, `enviar_comunicacao`.
- **Não mudou:** o web segue só leitura (`HUB_ESCRITA_HABILITADA=false` no `.env`, P-29); `SMTP_MODE=stub` em
  staging, então os e-mails continuam pendentes até a P-27 (o job avisa a cada minuto, sem erro).
- **Voltar atrás:** restaurar o `.env.jobs.bak-20261119` e recriar o serviço de jobs; desligar a flag com
  `UPDATE feature_flag SET ligada = 0 WHERE chave = 'solicitacoes_crm'`.

Não verificado nesta virada: resposta da Central chegando à conversa pela tela e desbloqueio (parte do
William no CRM). Registros de teste a cancelar no CRM: `CAS-286631-X8D7T1`, a oportunidade `c13e3197-…` e
`CAS-286630-X4G6Z4` (aberta pelo App).

## 2026-11-13 — Ensaio: texto do bloqueio de mensagens corrigido (fast-path)

No ensaio pela tela, o William bloqueou o envio no CRM **sem encerrar a ocorrência** e a conversa mostrou
"Esta conversa foi encerrada pela Central. Para falar conosco, abra uma nova solicitação." (texto sugerido pelo
hub, o mesmo do App). Está errado para o caso: o registro segue aberto e uma nova solicitação do mesmo tipo
seria recusada pela regra de um aberto por tipo. Novo texto em `frontend/src/components/Conversa.tsx`:
"A Central desativou o envio de mensagens nesta solicitação. Ela continua em atendimento e você acompanha as
respostas por aqui." — sem o link "Abrir nova solicitação". Vitest 215, `tsc -b` e ESLint limpos. A mesma
frase está no App: avisar a sessão do App (P-80). Confirmado no ensaio: a coluna `pode_enviar_mensagem` do hub
esconde a caixa de envio com o registro aberto.

## 2026-11-13 — P-85 fechada: pedido órfão do contato sintético antigo encerrado

O William rodou em produção, depois do deploy `3e13f44f`:
`docker compose --profile jobs exec area-associado-jobs python -m scripts.ensaio_espelho encerrar-antigo` →
`cancelado: 97ac2479-daac-4272-a921-e9c5544cdaa6 (estava enviada)`. Era a linha do ensaio de 04/11
(`CAS-285559-X6N4J7`, excluída do CRM com o contato). Só efeito local, pela máquina de estados; nada apagado.
A sincronização não tem mais pedido aberto de contato inexistente.

## 2026-11-13 — P-78 e P-79: grants e cota aplicados no hub; conferência das duas contas

O hub confirmou em 13/11 (adendo): `area-associado` com `solicitacao.listar`, `interacoes_listar` e `produtos`
e cota de 30.000/dia; `area-associado-jobs` com `criar`, `listar` e `interagir` e 25.000/dia. Conferência depois
do deploy `3e13f44f`, com o contato sintético `1538029d-…` (só contagens):

| Conta | Resultado de `check_hub --solicitacoes` |
|---|---|
| `area-associado` | `produtos: ok (12/12 ativos)`, `listar: ok (2 registros; canais: 100000000)`, `interacoes_listar: ok (1 mensagem no registro mais recente)`, `sem cpf: ok` |
| `area-associado-jobs` | `listar: ok (2 registros; canais: 100000000)`, `sem cpf: ok`; `produtos` e `interacoes_listar` sem grant (não exigidas nesta conta) |

Os dois registros são os que o William abriu pelo App em 13/11 (`CAS-286597-X6Y5C2` e uma oportunidade de
Seguro Auto, encerrados). `criar` e `interagir` da conta de jobs só são exercitados no ensaio (§4c): a
conferência não escreve. O adendo repete a coluna `pode_enviar_mensagem`, já implementada em `3e13f44`.

## 2026-11-13 — Deploy da paridade com o App (`3e13f44f`), flag desligada

Commit `3e13f44` em `origin/main`; `scripts/deploy.sh` às 16:21–16:23 (-03): build ok (inclui `npm run check`),
container `healthy`, smoke `db_check` ok, `check_oidc` ok, `csp_check` ok, `/health` ok. Anterior: `4a8eabf3`
(rollback: `scripts/deploy.sh --rollback`). Serviço de jobs recriado na mesma imagem (`healthy`, em simulação;
`enviar_mensagens` registrado a cada 20 s). `db_check` em produção voltou a **conforme** (20 tabelas, migrações
001–016). `solicitacoes_crm` = 0. e2e Playwright não refeito nesta rodada.

## 2026-11-13 — `pode_enviar_mensagem` do hub e contato excluído na sincronização (P-85)

Aprovado pelo William em 13/11 ("sim, junto"), com a opção "a coluna do hub manda".

**Adendo do hub (bloqueio de mensagens na lista)**
- 🔌 `app/integracoes/hub.py`: `RegistroCrm.pode_enviar_mensagem` (`bool | None`; só booleano é aceito, o resto
  = coluna ausente). `hub_stub.py` devolve a coluna (`sem_coluna_envio` simula o hub anterior).
- ⚙️ `app/dominio/solicitacoes/leitura_crm.py`: `_bloqueados` passa a combinar a coluna com o 403 visto na
  outbox; este só vale se a lista não respondeu, não trouxe o registro ou a coluna, ou é anterior à falha
  (`Leitura.lida_em`). O bloqueio deixou de ser definitivo: a Central desbloqueia e a caixa volta. Contrato da
  API e OpenAPI inalterados.
- 🎨 `frontend/src/components/Conversa.tsx`: com `nao_permitida`, o texto do App ("Esta conversa foi encerrada
  pela Central. Para falar conosco, abra uma nova solicitação.") e o link "Abrir nova solicitação".

**P-85 (contato excluído do CRM)**
- 🔌 `app/jobs/solicitacoes.py`: 404 `nao_encontrado` em `solicitacao.listar` deixou de encerrar a rodada da
  sincronização; os pedidos do contato viram divergência `nao_encontrada_no_crm`, são marcados como consultados
  e a rodada segue. Os demais erros do hub continuam parando a rodada.
- `scripts/ensaio_espelho.py encerrar-antigo`: cancela na área (máquina de estados, ator APM, com
  justificativa) o que ficou aberto do contato sintético antigo. Falta rodar em produção depois do deploy.

**Verificação:** pytest com MySQL 8.4 descartável (000–016): 539 passaram; Vitest (Node 24): 215; `tsc -b` e
ESLint limpos. Testes novos: leitura da coluna (6 casos), bloqueio/desbloqueio com cache, hub sem a coluna,
contato excluído na sincronização, texto na conversa. Build da imagem e e2e não refeitos. `encerrar-antigo`
não tem teste automatizado (só as peças que ele usa).

## 2026-11-13 — Contato sintético trocado (correção do hub)

O hub avisou em 13/11 que o contato sintético `8eb5da36-3847-ee11-be6f-00224837e097` foi excluído do CRM
pelo William, com todas as ocorrências e oportunidades dele. O novo é
**`1538029d-dbde-f111-84e8-7ced8db12239`**.

- Trocado onde o id ainda é usado: `scripts/ensaio_espelho.py` (`CONTATO_SINTETICO` e o cabeçalho),
  `docs/JOBS.md` (§4b e §4c) e os valores de exemplo de `tests/test_jobs_unidades.py` e
  `tests/test_fase2_unidades.py`. `scripts/check_hub.py` recebe o contato por argumento (nada a trocar);
  `.env`, `.env.jobs` e `.env.example` não guardam o id.
- As entradas antigas deste arquivo e a resposta já enviada ao hub
  (`docs/RESPOSTA-HUB-SOLICITACOES-2026-11-13.md`, com nota) mantêm o id antigo como histórico.
- **P-82 fechada**: a `CAS-285559-X6N4J7` foi excluída junto com o contato; nada a cancelar nem a migrar.
- **P-84 aberta e fechada no mesmo dia**: o hub confirmou que o contato novo já tem associação ativa no CRM
  (data 01/01/2026; passa em todas as carências). O ensaio pode usá-lo.
- `docs/JOBS.md` §4c: lista do contato começa vazia, hub sempre por `contact_id` (o CPF de teste não está
  liberado nas contas da área).

## 2026-11-13 — Retorno do hub à resposta da área: cinco ajustes (adenda da ADR-0024)

O hub aceitou contas, grants e cota (web 30.000/dia) e respondeu às cinco perguntas. Decisões do William:
**aceitar** a regra de unicidade do App em `outros` (DIV-49, nada muda na área) e executar os cinco ajustes.

| Ajuste | Onde |
|---|---|
| Rótulo pela **entidade** (ocorrência → "a Central"; oportunidade → "a APM"); `aberta()` para unicidade e caixa de envio | `situacao_crm.py`, `leitura_crm.py` |
| 429 `cota_pii_esgotada` → `cota_esgotada`: leituras pessoais da conta suspensas por 15 min; escritas e `produtos` seguem; sistêmico nos jobs | `integracoes/hub.py`, `jobs/politica.py` |
| Conversa com limite 20 e cache em memória; relê só quando `ultima_interacao_em` muda, quando o job acabou de publicar ou em `?atualizar=true` | `mensagens.py`, `api/v1/solicitacoes.py`, `Conversa.tsx`; `HUB_CONVERSA_LIMITE`, `HUB_CONVERSA_TTL` |
| Bloqueio pela Central aprendido no 403 `interacao_nao_permitida` e guardado por registro (sem migração: lido da outbox); canal restrito a App/Minha APM | `leitura_crm.py` |
| Cancelamento com o registro aberto: "escreva na conversa"; aviso some quando o CRM já encerrou | `SolicitacaoDetalhe.tsx` |

**Pendências fechadas:** **P-83** — produto no ar no hub desde 12/11 (`CRM_PRODUTO_HABILITADO=true`, aceite feito
pelo App); o merge que falta é só do repositório. **P-74** — sem ferramenta de status **por desenho** (a
credencial do hub não altera ocorrência nem oportunidade): a resposta do associado é a conversa e o
cancelamento é pedido por mensagem; a divergência com a spec fica na DIV-48. P-78 e P-79 aceitas pelo hub
(falta aplicar no painel); P-80 e P-81 confirmadas em parte; P-82 com o William.

| Verificação | Resultado |
|---|---|
| pytest com MySQL 8.4 descartável (000–016) | 531 passaram, 0 falhas |
| pytest sem banco | 462 passaram |
| `tsc -b` + ESLint | sem erros |
| Vitest (imagem `node:24`) | 215 passaram |
| OpenAPI versionado | regenerado (parâmetro `atualizar`) |

Não refeitos depois destes ajustes: build da imagem e e2e Playwright (rodam no deploy). Nada commitado.

## 2026-11-13 — Solicitações em paridade com o App APM (contrato do hub de 13/11; ADR-0024)

O `mcp_hub` publicou o contrato para a Minha APM oferecer o mesmo serviço do App (catálogo comum, produto na
oportunidade, mensagens na Timeline, regra D-14). Plano aprovado pelo William em 13/11 com quatro decisões:
**web lê e job escreve**; tipos antigos fora do catálogo vão como **`outros`**; **paridade completa** atrás de
flag; **rótulos do App** em tudo que está no CRM. Código pronto e testado; **nada foi commitado nem implantado**
(aguarda pedido), `sql/016` ainda não aplicada, flag desligada.

**🔌 Integrador** — `app/integracoes/hub.py`: `produto_id` no pedido (só oportunidade; `sem_produto()`),
`solicitacao_produtos`, `solicitacao_interacoes_listar`, `solicitacao_interagir`, `RegistroCrm` com tipo, canal
e última interação (descrição só em trânsito, fora do `repr`; título descartado), erros tipados novos
(`interacao_nao_permitida`, `registro_fechado`, `produto_inativo`, `produto_indisponivel`,
`interacao_desabilitada`, `limite_titular` sem pausa do processo). `hub_stub.py` simula App, produtos, conversa,
bloqueio e limite. `catalogo_crm.py` reescrito com o §2 do contrato e a tradução dos tipos antigos
(`outro → outros`, `alteracao_cadastro → alteracao_cadastral`). `app/jobs/solicitacoes.py`: slug e produto no
espelho, 503 → reenvio sem produto, 422 → cancelamento pelo sistema, sincronização com 100000001/100000002.
`app/jobs/mensagens.py` (novo job `enviar_mensagens`, 20 s).

**🗄️ Atlas** — `sql/016_solicitacao_paridade.sql` (sha256 `428d0d99…dca0e`): 15 tipos no ENUM,
`solicitacao_mensagem` (outbox; texto apagado ao confirmar) e `solicitacao_leitura`, UPDATE por coluna, flag
`solicitacoes_crm`. `scripts/db_check.py` com as duas tabelas na allowlist. Roteiro em `PROVISIONAMENTO.md` §2.7.

**⚙️ Maestro** — domínio `situacao_crm.py` (situação/rótulo iguais ao BFF do App), `catalogo.py` (cache de
produtos), `leitura_crm.py` (fusão área ∪ CRM, cache por contato, `parcial`), `mensagens.py` (outbox,
idempotência, limites); carência e schemas dos tipos novos; regra `criada → cancelada` por `sistema/job`. API:
`GET /solicitacoes/tipos`, `GET|POST /solicitacoes/{id}/mensagens`, lista e detalhe fundidos, tudo atrás da flag
(404 `recurso_desligado`); `docs/api/openapi.json` regenerado; ação `solicitacao_mensagem_enviar`.

**🎨 Vitrine** — `pages/NovaSolicitacao.tsx` (catálogo com grupo Seguros, formulário único), `components/Conversa.tsx`
(sem polling; 429 com horário de liberação; encerrada = só leitura), lista com "Aberta pelo app", protocolo, selo
de resposta nova e aviso de lista parcial; `ApiError.retryAfter`; atalho na Ajuda.

**🛡️ Sentinela** — web segue sem escopo de escrita (teste prova que `interagir` não sai nem pede token);
`contact_id` sempre o da sessão; id de outro associado = 404; texto do CRM só em trânsito; CHECK anti-CPF na
outbox; nenhuma rota pública nova, CSP inalterada.

**📦 Estivador** — `scripts/check_hub.py --solicitacoes` (grants de leitura por conta, só contagens) e
`scripts/ensaio_espelho.py` (`criar --tipo`, `listar`, `mensagem`); `docs/JOBS.md` §4c (ensaio da paridade).

| Verificação | Resultado |
|---|---|
| pytest sem banco (imagem derivada, `/dev/null` sobre `.env`) | sem falhas; integração pulada |
| pytest com MySQL 8.4 descartável, migrações 000–016 em ordem | 528 passaram, 0 falhas (14 novos em `test_paridade_integracao.py`, 53 em `test_paridade_unidades.py`) |
| `sql/016` como root + reaplicação | aplicou limpa; reaplicação sem erro e sem mudança |
| Grants como `apm_area` | UPDATE de `contact_id`/`registro_id` e DELETE recusados nas duas tabelas; CHECKs recusam CPF, texto ausente em `pendente` e texto guardado em `enviada` |
| `db_check` no ensaio | `conforme` (UPDATE por coluna nas duas tabelas novas) |
| `tsc -b` + ESLint | sem erros |
| Vitest (imagem `node:24`) | 214 passaram (12 novos em `Paridade.test.tsx`) |
| Scripts no ensaio | `ensaio_espelho criar --tipo seguro_carro` / `estado` / `listar` / `mensagem` e `check_hub --solicitacoes` (stub) executados |
| Build da imagem (`DOCKER_BUILDKIT=0`, tag de conferência `area-associado-teste:build`) | ok: `npm run check` em Node 24, `vite build` e verificação do OpenAPI dentro do build |
| e2e Playwright (imagem nova, MySQL 000–016, hub simulado, flag **ligada**) | 46 passaram, 5 pulados (3 = cenário "flag desligada"); 0 CSP, 0 axe; `e2e/paridade.spec.ts` nos 3 viewports |
| e2e com a flag **desligada** (`paridade` + `fase3`) | 12 passaram, 3 pulados: sem "Nova solicitação", rotas novas em 404 `recurso_desligado`, telas da Onda 2 inalteradas |

O e2e exige `HUB_ESCRITA_HABILITADA=true` no container local (perfil editável): sem isso, `fase2` (perfil) e o
teste de foco em celular falham por configuração, não por código.

**`sql/016` aplicada em produção pelo operador em 13/11** (`OK 016`, registrada em `schema_migrations` com o
sha256 acima; migrações 001–016): UPDATE por coluna em `solicitacao_mensagem` e `solicitacao_leitura` conferido em
`SHOW GRANTS`, flag `solicitacoes_crm = 0`. O `db_check` do container em produção (imagem `4a8eabf3`, anterior a
esta entrega) acusa as duas tabelas fora da allowlist — esperado até o deploy, que leva a allowlist nova.

**Não feito nesta entrega:** commit e deploy; grants no hub; ensaio com o contato sintético
(conversa e lista dos dois canais com o hub real só são prováveis nele: o hub simulado não é compartilhado
entre o processo web e o de jobs). Pendências novas: P-78 a P-83. Divergências registradas: DIV-47
(rótulos do App × spec §8.5) e DIV-48 (resposta vira conversa). Resposta ao hub (§8 do contrato) em
`docs/RESPOSTA-HUB-SOLICITACOES-2026-11-13.md`.

## 2026-11-04 — Espelho das solicitações por incident/opportunity (P-06 e P-66; ADR-0023)

O mcp_hub implantou `solicitacao.criar`/`solicitacao.listar` com contrato diferente do proposto pela área
(`task` + três ferramentas). Plano aprovado pelo William em 04/11 com seis decisões: cancelar/responder
bloqueados depois do envio, regra nova da P-66, texto fixo do pendente vindo do CRM, mensagem livre ≤ 1700
unidades UTF-16, cadência de 6 h com teto de 5.000 linhas/dia e cota de 25.000, `sql/015` com as reservas
deslocadas.

- 🗄️ **Atlas** — `sql/015_solicitacao_crm.sql` (sha256 `4fdae22b…186f0e`): `crm_entidade`, `crm_protocolo`,
  `crm_estado`/`crm_status`, `crm_consultado_em`, `crm_sync` + `retido`, CHECKs `crm_id = id`, par e
  formato do protocolo, `GRANT UPDATE` nas 5 colunas. REQUISITOS §6.2 renumerado (016–025), PROVISIONAMENTO §2.6.
- 🔌 **Integrador** — `hub.py`: `PedidoCrm`/`CriacaoCrm`/`RegistroCrm`, `solicitacao_criar` (resposta fora do
  contrato = `escrita_indeterminada`), `solicitacao_listar` (descarta título/descrição), pausa do processo
  pelo `Retry-After`, códigos `conflito`, `catalogo_crm_invalido`, `canal_nao_configurado`,
  `escrita_indeterminada`; `hub_stub.py` no contrato novo; jobs: espelho cria ocorrência ou retém, sincronização
  por contato com cadência, página ampliada, teto diário e transição só na mudança do par; `JOBS_ENSAIO_CONTATOS`;
  `scripts/ensaio_espelho.py`.
- ⚙️ **Maestro** — `catalogo_crm.py`, `crm.py` (texto em UTF-16, pior caso por tipo, corte marcado, CPF),
  máquina com `(apm, crm)` `pendente_associado → em_atendimento` e 409 `na_central`; API com `protocolo` e
  `na_central`; limite UTF-16 na mensagem livre (API e Ajuda); OpenAPI regenerado.
- 🎨 **Vitrine** — detalhe com "Protocolo na Central", orientação para cancelar/complementar pela Central e
  aviso próprio do pendente vindo do CRM; `MENSAGEM_MAX` 1700.
- 📦 **Estivador** — `docs/JOBS.md` §2/§3/§4b/§5, `docs/CONTRATO-HUB.md` §Solicitações reescrita, ADR-0023.

| Verificação | Resultado |
|---|---|
| pytest na imagem, sem banco | 393 passaram, 52 pulados (MySQL) |
| pytest com MySQL 8.4.11 descartável, migrações 000–015 | 446 passaram |
| Ensaio da `015` como `apm_area` | CHECKs recusam `crm_id ≠ id`, par incompleto, protocolo inválido e protocolo em oportunidade; UPDATE de `dados` 1143; DELETE 1142; reaplicação 3822 sem mudança |
| `db_check` no ensaio | `conforme`, migrações 001–015, partições 26/26 |
| `npm run check` (tipos, ESLint, Vitest) | 202 testes passaram |
| e2e Playwright (imagem nova, MySQL 000–015, hub simulado) | 43 passaram, 2 pulados; 0 CSP, 0 axe |

`sql/015` aplicada em produção pelo operador em 04/11 (`OK 015`, registrada em `schema_migrations` com
o sha256 acima). Commit `4a8eabf` com push; deploy `4a8eabf3` em 04/11 16:16 (healthy, smoke `db_check`/`check_oidc`/
`csp_check`/`/health` ok; anterior `d5f2a642`); jobs recriados na imagem nova, `modo=SIMULAR`,
`escrita_hub=False`, espelho e sincronização sem erro (0 pedidos, 0 contatos).

**Ensaio em produção (04/11, contato sintético, execução avulsa com `JOBS_ENSAIO_CONTATOS`):**
P-77 escopo provado (`check_hub` → `ferramentas:ler ferramentas:escrever`). 16:33 — pedido
`97ac2479-daac-4272-a921-e9c5544cdaa6` (tipo `outro`, sem comunicação) espelhado em 2,0 s (`lidos=1 gravados=1
erros=0`): `enviada`, `crm_sync=ok`, ocorrência **`CAS-285559-X6N4J7`**, par 0/1 (grant `solicitacao.criar`
provado). `repetir` → `criada=False`, mesmo protocolo (idempotência do hub provada). Faltam: sincronização
após a Central pôr em "Aguardando detalhes" (prova `solicitacao.listar` e a transição 0/3) e o cancelamento.
Pendências abertas nesta entrega: P-74 (ferramenta de status), P-75 (cursor), P-76 (códigos do tenant e
`detalhes` no 404), P-77 (painel: falta a cota e a correção do RUNBOOK do hub).

## 2026-11-03 — P-19: pós-reboot conhece a área, o hub e os jobs (TI-72)

`~/verificar-pos-reboot.sh` editado (backup `~/verificar-pos-reboot.sh.bak-20261103`), a partir de
`deploy/verificar-pos-reboot.patch.md` e com quatro desvios achados ao rodar:

- 16 containers esperados, com `appapm-cron`, `mcp_hub`, `area_associado` e `area_associado_jobs`;
  saúde declarada dos três serviços novos; **container fora da lista** vira falha (achou `kind_agnesi`, P-73).
- `/health` de `minha` e `mcp`, `/db-health` 403 na borda e o catch-all da 443 testado por host
  desconhecido em `127.0.0.1`, com controle `parceiros` = 200.
- Bloco do certificado de origem (falha de propósito até a P-01) e Tracebacks de área, jobs e hub.
- **Leitura de log por janela refeita** (P-71): `docker logs --since` não devolvia nada para o
  porteiro, então `real_ip`, `crit/emerg` e `5xx` passavam sem ler log. Mesmo conserto em
  `scripts/alertas.sh`, que agora conta de verdade (24 h: 5xx=2, 429=6 no porteiro; 1 h: o 429 da prova
  da TI-08).

**Evidência:** `bash -n` ok; execução com 23 ok e 5 falhas, todas reais: swap com 1 arquivo (P-72),
`kind_agnesi` unhealthy e fora da lista (P-73), certificado vencido e temporário (P-01).

## 2026-11-03 — P-61: orientação do monitor externo para o Grafana

Decisão do usuário: o monitor externo fica no Grafana, feito pela sessão do Claude Code do servidor do
Grafana. Entregue `docs/handoff/MONITOR-EXTERNO-GRAFANA.md`: descoberta do ambiente, três caminhos
(Synthetic Monitoring, blackbox no Prometheus existente, Prometheus + blackbox novos), 9 checagens
(7 sites, `/db-health` = 403 como checagem de segurança, validade do certificado de borda), 4 regras de
alerta e o bloco de resposta. Códigos e tempos medidos da EC2 na mesma data. A P-61 fecha quando o
bloco voltar preenchido.

## 2026-11-03 — P-34: catch-all na 443 do porteiro (TI-71)

`deploy/nginx_porteiro/_00_padrao.conf.example` copiado para `sites-enabled/_00_padrao.conf`
(`listen 443 ssl default_server; server_name _; return 444;`). A porta 80 continua com o default em
`apm_parceiros.conf`. Antes, conferência no DNS do Cloudflare: os únicos registros A para `52.67.3.198`
são os 7 vhosts (`app`, `formulario`, `login`, `mcp`, `minha`, `parceiros`, `totalpass`); nenhum CNAME
aponta para eles (`ftp`/`wap` apontam para a raiz, em `179.188.52.197`; `enquete` para host externo).
**Evidência:** `nginx -t` ok; os 7 hosts com o código de antes (`minha` 303, `app` 302, `mcp` 403, os
demais 200); pelo próprio host, `--resolve naoexiste.apm.org.br:443:127.0.0.1` = `000` com `444` no log do
porteiro, e o controle `parceiros` pelo mesmo caminho = 200. **Correção:** o `000` de
`https://52.67.3.198/` usado na hora não prova o catch-all: é timeout de 10 s (a 443 pública não responde
à própria EC2; hipótese: security group só com o Cloudflare). Reverter: apagar o arquivo e recarregar.
Observação lateral: o Cloudflare marca alerta no TXT de SPF da raiz, fora do escopo do porteiro.

## 2026-11-03 — Porteiro: zonas de limite da Onda 2 (TI-08)

O operador copiou `deploy/nginx_porteiro/area_associado.conf.example` sobre o vhost real (backup em
`~/porteiro-bak/area_associado.conf.20261103`, fora de `sites-enabled`), depois de confirmar com
`nginx -T` que `area_solicitacoes`, `area_download` e `area_chave_escrita` não existiam em outro vhost.
**Evidência:** `nginx -t` ok e reload sem `emerg`/`alert`; rajada de 15 POST sem sessão em
`/api/v1/solicitacoes` = 14 × 401 e o 15.º 429 (5 r/s, burst 10); os 7 hosts com o código de antes
(`minha` 303, `app` 302, `totalpass`/`parceiros`/`login`/`formulario` 200, `mcp` 403 na raiz) e
`/health` de `minha` e `mcp` 200. O catch-all da 443 (`_00_padrao.conf`, P-34) ficou para depois de
conferir no Cloudflare quais nomes apontam para `52.67.3.198`: o log do porteiro não grava o host, e um
nome sem vhost próprio, que hoje cai em `apm_parceiros.conf`, passaria a receber 444 (520 no Cloudflare).

## 2026-11-03 — Serviço de jobs no ar, em simulação

O operador criou a conta `area-associado-jobs` no painel do hub (M-8) e o `.env.jobs` (0600, fora do
git, 6 chaves, `JOBS_APLICAR=0`, `HUB_ESCRITA_HABILITADA=false`) e subiu
`docker compose --profile jobs up -d area-associado-jobs`. **Evidência:** container `(healthy)`; boot
com `RDS ok` em TLSv1.3, `modo=SIMULAR`, `hub=real`, `escrita_hub=False`, `smtp=stub`,
`hub_client_id=area-associado-jobs`; os quatro jobs periódicos com `ok`, zero erros e zero abortados
em `python -m app.jobs --estado`. `situacao_carteirinhas` aparece `PARADO` só porque ainda não teve
a primeira execução diária, às 03:00 (ver P-70).

**Conta M-8 provada** com `docker compose --profile jobs exec area-associado-jobs python -m scripts.check_hub`:
`client_id : area-associado-jobs`, `token : ok (ferramentas:ler)`, `edição : desligada`, `sem cpf : ok`,
`campos : 14/14` no perfil e `situacao : ok (ativo; registro ativo)` com `campos : 12/12`. A varredura
noturna usa cota própria e não divide a da conta web.

## 2026-11-03 — Migrações `sql/008` a `014` aplicadas no RDS `mysql-producao`

Aplicadas pelo operador, uma por vez, entre 16:11 e 16:12, com snapshot manual antes pelo console.
Hashes conferidos com os do repositório antes de aplicar e registrados em `schema_migrations`.

| Versão | Arquivo | sha256 (início) |
|---|---|---|
| 008 | `008_particao_eventos.sql` | `8c3e26ad` |
| 009 | `009_flags_v2.sql` | `b9a2a362` |
| 010 | `010_solicitacao.sql` | `16c9518e` |
| 011 | `011_job_execucao.sql` | `4e80bba8` |
| 012 | `012_comunicacao_notificacao.sql` | `1477bd96` |
| 013 | `013_ajuda_parametro.sql` | `92fa92cd` |
| 014 | `014_carteirinha_revogacao.sql` | `9595dc35` |

**Evidência:** `scripts/db_check.py` em produção com `resultado : conforme`, 18 tabelas, migrações
001–014, `evento_log=26 evento_uso=26` partições, UPDATE só nas tabelas e colunas da allowlist;
`feature_flag` com 15 linhas; `parametro` com 5 chaves; `central_telefone` = `(11) 3188-6200` e `central_horario` = `Segunda a sexta, das 8h às 18h`
preenchidos em seguida pelo operador (P-69, texto a validar com a Central); `app.prontidao.recursos()` no container = `solicitacoes: True, ajuda: True`. P05 e P14 saem de
"em construção".

## 2026-10-30 — M-7: grant do hub para `associado.situacao` e `historico_associacao`

Aplicado pelo operador no painel do `mcp_hub` (conta `area-associado`, grant exato nas duas
ferramentas). **Evidência:** `scripts/check_hub.py` em produção imprime
`situacao : ok (ativo; registro ativo)` e `campos : 12/12`. Destrava a verificação da carteirinha em
tempo quase real (TI-45) e o job `situacao_noturna` pela conta web até a M-8 existir.

## 2026-10-30 — Onda 2: solicitações, Ajuda, carteirinha em tempo quase real e serviço de jobs (no ar)

**Plano:** `docs/PLANO-EXECUCAO.md` §Onda 2 (contrato de API fixado antes do código), aprovado pelo usuário
("pode seguir com a onda 2"). Decisões já tomadas na Onda 1 (ADR-0018..0022). Numeração das migrações passou
a seguir a ordem de criação (REQUISITOS §6.2): 010 solicitação, 011 jobs, 012 comunicação, 013 ajuda e
parâmetros, 014 revogação da carteirinha. Quatro frentes: A (núcleo), B (carteirinha), D (front) em paralelo;
C (jobs) depois de A e B.

**Entregue:**
- **Solicitações (TI-14..16, TI-08, TI-57):** `sql/010_solicitacao.sql` (8 status da spec, `sem_retorno_desde`,
  vínculos com benefício/parceiro/tipo, canal, prazo, avaliação, idempotência, `crm_*` com 4 valores; UPDATE
  **por coluna**; `solicitacao_evento` só INSERT com ator/origem/justificativa/`conteudo_enviado` = campos +
  sha256); `app/dominio/solicitacoes/` (máquina de transições pura com UPDATE condicional e 409, schemas por
  tipo com allowlist e anti-CPF, rótulos, serviço); `app/dominio/limites_negocio.py` (ADR-0020); API
  `/api/v1/solicitacoes` (lista com cursor, detalhe com linha do tempo, criar, cancelar, responder, avaliar);
  `solicitacoes_aguardando` real e `recursos` (prontidão por tabela) em `/sessao`; declaração de associado com
  carência de 1 mês para "AMB prova de título".
- **Comunicação (TI-18):** `sql/012_comunicacao_notificacao.sql` (outbox com dedupe, envio e supressão
  append-only, `notificacao`, `fila_ligacao`); `app/dominio/comunicacao.py`; A04/A05/A06/A16 gravados na mesma
  transação do negócio.
- **Ajuda P14 (TI-20, TI-22):** `sql/013_ajuda_parametro.sql` (`faq`, `texto_sistema`, `parametro`, só leitura
  para o web); `/api/v1/ajuda/faq`, `/contato`, `/formulario`, `/cancelamento` (flag `cancelamento_online`,
  step-up, janela de arrependimento, nunca escreve no CRM); página `/area/ajuda` no menu.
- **Carteirinha (TI-45, TI-46):** `sql/014_carteirinha_revogacao.sql`; verificação pública consulta
  `associado.situacao` no hub com cache de 10 min e limite global de 60/min por processo, revogação quando o
  CRM diz cancelado, fallback para o cache; `GET /carteirinha/imagem.png` e `/documento.pdf` gerados no servidor
  (Sora, sem metadados, 10/h) com evento `carteirinha_baixar`; número de associado no cartão; estado revogada.
- **Jobs (TI-01, TI-17, TI-19):** `sql/011_job_execucao.sql`; `app/jobs/` (loop in-process, `GET_LOCK`,
  `job_execucao`, heartbeat, 3 falhas → `evento_log`, dry-run por padrão `JOBS_APLICAR=0`); jobs
  `espelhar_solicitacoes`, `sincronizar_solicitacoes` (dry-run até as ferramentas `solicitacao.*` no hub, P-06),
  `marcar_sem_retorno`, `enviar_comunicacao` (SMTP; em staging com SMTP simulado não marca `enviado`),
  `situacao_carteirinhas` (03h, lote 200); serviço `area-associado-jobs` no compose com `profiles: ["jobs"]`;
  `/db-health` com a última execução de cada job; `alertas.sh` com a seção de jobs; `docs/JOBS.md`; contrato
  `solicitacao.*` em `CONTRATO-HUB.md`; zonas `limit_req` no vhost de exemplo (`OPERACAO.md` §11).
- **Front (TI-10, TI-21, TI-22, TI-46):** **React Router 7.18.4** (`npm audit` 0; **P-40 resolvida**),
  `lib/navegacao.ts` + regra ESLint contra navegação com destino dinâmico; P05 (lista com abas, detalhe com linha
  do tempo, cancelar, responder, avaliar 0–10); P14; carteirinha com nº, downloads e revogada; telas novas
  carregadas sob demanda (bundle inicial 232 kB).
- **Correção encontrada no e2e da integração:** o `Dialogo` era montado dentro do `<main>`, cujo contexto de
  empilhamento deixava a barra inferior do celular cobrir o rodapé do modal e seus links clicáveis por cima
  dele (WCAG 2.2 2.5.8). Passou a usar portal em `document.body`, com a raiz da SPA `inert` enquanto aberto e o
  scrim sob o painel; teste Vitest novo.
- Docs: REQUISITOS alinhado ao contrato efetivo (rota do PDF, fallback da verificação, `recursos`, teto de 24 h
  móveis, forma do 409 `nao_elegivel`); PROVISIONAMENTO §2.5 com o laço 010–014 e os sha256.

**Evidências:** pytest **351 passed / 47 skipped** sem banco (398 com MySQL 8.4 e as 14 migrações, frente C);
ensaios das migrações em MySQL 8.4.11 com `db_check` real "conforme"; Vitest **201**; build da imagem
(com `npm run check` e verificação do OpenAPI); **e2e 43 passed / 2 skipped** (desktop-1440, mobile-390,
mobile-360; MySQL com `sql/000`–`014`; 0 violação de CSP, 0 axe WCAG 2.2 AA; P05, P14 e downloads da carteirinha
de ponta a ponta); `scripts/deploy.sh` aprovado nos 4 smokes; em produção `recursos` = indisponível até o
operador aplicar as migrações e `db_check` "conforme" com aviso da 008.

**Fica com o operador:** `sql/008`–`014` (snapshot antes; 014 em janela de pouco tráfego), M-7, `.env.jobs` e
`--profile jobs`, zonas do porteiro, Onda 0. Novas pendências: P-66 (conclusão vinda do CRM a partir de
`pendente_associado`), P-67 (rotação do token), P-68 (`CENTRAL_EMAIL`), P-69 (conteúdo da Ajuda).
Próxima: **Onda 3** (P13 LGPD; DEC-06, 26, 27).

## 2026-10-30 — Onda 1 do plano de execução: base transversal da spec v2 (no ar)

**Plano:** `docs/PLANO-EXECUCAO.md` (7 ondas, do mais fácil ao mais problemático), aprovado em 30/10 com
as decisões DEC-01/02/04/13/22/28/29 (→ ADR-0018 solicitações v2, ADR-0019 serviço de jobs, ADR-0020 limites
por contagem no banco, ADR-0021 flags v2) e DEC-03 parte de banco (→ ADR-0022 `apm_area_bo`/`apm_area_painel`).
Executada por cinco frentes paralelas (Vitrine, Maestro+Sentinela, Atlas+Estivador, Integrador, REQUISITOS).

**Entregue (TI do levantamento §12):**
- **Backend (TI-05, TI-04 parcial, TI-09, TI-13, TI-07, TI-11):** `app/uso.py` com 51 ações e `detalhes` tipados
  em todas as origens (nomes da spec: `acesso_primeiro`, `home_bloco_clicar`, `uso_registrar`, `carencia_vencer`,
  `solicitacao_avaliar`, `cancelamento_pedir`, `consentimento_alterar`, `fatura_segunda_via`, `vitais_web`,
  `erro_js`…; `fatura_pdf_baixar` retirada); `acesso_primeiro` emitido no primeiro login; `exigir_reautenticacao`
  reutilizável (`CELULAR_EXIGE_REAUTH`, desligada); 7 flags novas em `sql/009_flags_v2.sql`; OpenAPI como artefato
  (`docs/api/openapi.json`, modelos Pydantic de resposta, `operation_id` estável, verificação no build do
  `Dockerfile`); catálogo de campanha `utm_*`/`g=A0n` (`frontend/src/lib/campanha.ts` + validação no servidor);
  teste `AcaoUi` = `ACOES_UI`.
- **Front (TI-61, TI-62, TI-63, TI-65, TI-69, TI-23, TI-68):** voz §3.3 (sem exclamação, verbo nos botões,
  "Associado", "Meu valor"), alvos 44 px, `scroll-padding-bottom`, `100dvh`, axe **WCAG 2.2 AA** em todas as rotas,
  projeto `mobile-360` (WebKit configurado via `E2E_WEBKIT=1`; host sem libs), 10 primitivos puros com Vitest
  (`SeloEstado`, `Dialogo`, `Accordion`, `Combobox`, `Tabs`, `BarraProgresso`, `Skeleton`, `EstadoErro`,
  `GrupoOpcoes`, `ImagemSegura`), sub-rotas no shell (`/beneficios/{slug}`, `/solicitacoes/{uuid}`,
  `/eventos/{id}`; `h1` da página; `pagina_ver` sem dado pessoal), template de teste por tela, LICENSES/errata
  ADR-0017.
- **Banco e infra (TI-02, TI-03, TI-78, TI-74, TI-76, TI-12 + Onda 0):** `sql/008_particao_eventos.sql`
  (partição mensal de `evento_log`/`evento_uso`, 26 partições + `pMAX`, ensaiada em MySQL 8.4.11 com
  `db_check` real "conforme" e 11 testes `mysql`; sha256 `8c3e26ad6c816391f861ead35acd0a0b2f9c4d0e7cc51e06f6edd2932e6ec493`;
  **aplicação pelo operador**, PROVISIONAMENTO §2.3); `scripts/db_check.py` com políticas por usuário
  (`apm_area`, `apm_area_bo`, `apm_area_painel`), falha em tabela da allowlist sem grant, allowlist só de
  migradas, checagem de partições; compose com `TZ=America/Sao_Paulo`, tmpfs `size=64m,noexec`, pids 256;
  `scripts/deploy.sh` (tag por sha, healthy, smoke `db_check`/`check_oidc`/`csp_check`/`health`, rollback com
  `--force-recreate`, `--dry-run`); `scripts/alertas.sh`; `deploy/nginx_porteiro/_00_padrao.conf.example`;
  `deploy/verificar-pos-reboot.patch.md`; `docs/OPERACAO.md` (P-01, P-36, P-34, P-19, monitor, backup/restore,
  partições, rotação de chaves, alertas, hub); CUTOVER.md e comentário do vhost atualizados; `csp_check.py`
  passou a esperar 303 em `/` (raiz redireciona desde 20/10 — era um falso negativo, pego pelo `deploy.sh`).
- **Hub (TI-47, TI-51 parcial) — `SistemasTiAPM/mcp_hub`:** `associado.situacao` e `associado.historico_associacao`
  por `contact_id` **sem coluna `cpf`**, `situacao_normalizada` (enum fechado), `statecode`; titular auditado por
  CPF resolvido internamente e por contato; conta `area-associado-jobs` documentada (RUNBOOK 4b, M-8); M-7 (grant
  no painel) e M-9 (option set de `alf_status_associativo`) abertas. Na área: `hub.situacao_consultar` +
  stub, `check_hub` com passo `situacao` (falha se vier `cpf`), CONTRATO-HUB atualizado. **Hub reconstruído e
  em produção em 30/10** (`db_check` OK; smoke do IdP `check_crm` OK: as duas ferramentas aceitam `contact_id`).
- **Docs (TI-06):** `REQUISITOS-minha-apm.md` **v0.2** (1 371 → 2 501 linhas; 71 RFs novos; §6 com `sql/008..022`;
  §7 com 8 status; §8 catálogo unificado; D-15..D-19); ADR-0018..0022 + índice; `PLANO-EXECUCAO.md`;
  PENDENCIAS (P-41 respondida; Onda 0 como ações do operador); levantamento com 20 TI marcados ✅ e DEC decididas;
  skill `spec-minha-apm` atualizada.

**Evidências:** pytest na imagem **202 passed / 11 skipped** (`mysql`), `openapi: em dia`; `npm run check`
em Node 24: typecheck, ESLint e **Vitest 118** verdes; build da imagem (com `npm run check` e verificação do
OpenAPI) ok; **e2e Playwright 34 passed / 2 skipped** (desktop-1440, mobile-390, mobile-360; 0 violações de
CSP, 0 violações axe WCAG 2.2 AA em 10 rotas × 3 viewports; MySQL 8.4 descartável com `sql/000..009`);
`scripts/deploy.sh --sem-pull` → "deploy de 6a20cbf2 concluído" (container recriado com `TZ`/tmpfs/pids,
healthy, 4 smokes ok); em produção: `check_hub` 14/14 campos sem CPF e passo `situacao` acusando "sem grant"
(esperado até M-7); `db_check` "conforme" com aviso "sql/008 ainda não aplicada" (esperado).

**Fica com o operador:** M-7 (grant exato de `associado.situacao`/`historico_associacao` à conta
`area-associado` no painel do hub); `sql/008` e `sql/009` no RDS (snapshot antes; PROVISIONAMENTO §2.3/§2.4);
P-36, P-01, P-34, P-19, P-61 (`OPERACAO.md` §2–§5); P-59/P-60 (IAM e teste de restauração); WebKit no host
de e2e (`npx playwright install --with-deps webkit`, root). Próxima: **Onda 2** (Fase 3 ampliada), sem nova
rodada de decisões.

## 2026-10-29 — Levantamento técnico da especificação funcional v2 da agência

**Entrada:** PDF "MINHA APM _ ESPECIFICAÇÕES.pdf" (*especificação funcional para a TI, v2, 30/09/2026*,
Comunicação Encantada, 34 páginas) colocado em `docs/` pelo usuário. **Pedido:** só levantamento
(sem código de produto), separando o que é TI do que depende de terceiro; specs de conhecimento;
skills de prontidão.

**Entregue (sem commit; o usuário decide):**
- `docs/spec-v2/ESPECIFICACAO-FUNCIONAL-v2-2026-09-30.pdf` (o original, renomeado para ASCII) e
  `.md` (transcrição fiel, 15 seções, tabelas e âncoras) + `docs/spec-v2/INDICE-IDS.md` (mapa de
  P01–P17, B01–B13, A01–A20, tipos 1–6, 8 status, 28 eventos, códigos ACE/HOM/…/F0-0n → spec →
  REQUISITOS/ADR/código).
- `docs/LEVANTAMENTO-TECNICO-spec-v2.md`: reconciliação F0–F3 × fases 1–8, checklist do gate F0,
  páginas P01–P17 e backoffice B01–B13 (escopo novo, decisão do usuário), motor de regras (6 estados,
  carências, tipos de ativação, máquina de 8 status, cálculo de valor, recomendação v1), dados e
  analytics (modelo de dados `sql/008+`, catálogo unificado de eventos, indicadores 1–14, LGPD),
  comunicação A01–A20 × RD Station, 13 integrações e contrato de dados §13.2 campo a campo, RNFs,
  **46 divergências DIV-nn**, **36 decisões DEC-nn**, **92 tarefas TI-nn** (43 podem começar hoje) e
  **38 dependências externas EXT-nn**, síntese por persona e rastreabilidade.
- Método: 3 agentes de inventário (REQUISITOS × spec, código, repositórios irmãos) + 6 análises por
  persona (Sentinela, Atlas, Maestro, Integrador, Vitrine, Estivador) consolidadas.
- `docs/PENDENCIAS.md`: P-42 a P-65 (uma por dependência externa nova), roteiro com coluna "F da
  spec", Fase 3 ampliada e Fase 3b, correção de "sql/007 seed", P-10 e P-15 anotadas.
- `docs/REQUISITOS-minha-apm.md` §0: aviso da spec v2 e do delta (revisão v0.2 = TI-06).
- `CLAUDE.md`: spec v2 e levantamento entre os documentos que governam; `WP_MODE` marcado como alvo.
- Skills de projeto em `.claude/skills/`: `spec-minha-apm` (mapa de conhecimento e precedência),
  `nova-fase-minha-apm` (checklist de abertura/fechamento de fase), `integracao-terceiro-minha-apm`
  (roteiro do Integrador).
- Verificação: script de cobertura (todo ID da spec no índice e no levantamento; todo EXT com P-xx;
  todo TI com camada/persona/fase; links relativos) — resultado registrado no final do levantamento.

**Decisões do usuário em 29/10:** criar as 3 skills; backoffice levantado como escopo novo com "onde
vive" em DEC-03; spec versionada em Markdown. Nenhuma decisão anterior reaberta.

**Achados que mudam o próximo plano (Fase 3):** adotar os 8 status da spec já na `sql/008`
(DEC-01); P14 entra na Fase 3; outbox de comunicação e `notificacao` produzidas desde a Fase 3;
serviço de jobs nasce agora; verificação pública da carteirinha precisa consultar a situação
(DIV-13); P-01 (certificado vencido), P-36 e monitor externo são os três itens sem código mais
urgentes.

## 2026-10-21 — Hub real em produção, só leitura (P-02 concluída)

**P-02 concluída.** Do lado do hub: provisão, conta `area-associado` com `ferramentas:ler`,
grants exatos e allowlist da `rede_publica`. Do lado da área: segredo em `HUB_CLIENT_SECRET`
(entre aspas simples, `.env` em `600`), `HUB_ESCRITA_HABILITADA=false` e, depois do deploy de
`28798a5`, `HUB_MODE=real`. **P-05 concluída** pelo hub (credencial de escrita, papel Read +
Write em `contact`, perfil de segurança de coluna); a escrita segue desligada até a P-29.

**Evidências (2026-10-21)**

| Verificação | Resultado |
|---|---|
| `scripts/check_hub.py` com o contato sintético `8eb5da36-…` | `token: ok (ferramentas:ler)`, `edição: desligada`, `sem cpf: ok`, `campos: 14/14`, `endereço: indisponível`, `UF do CRM: sigla ok` |
| Container após `HUB_MODE=real` | `healthy`, `/health` 200, `/db-health` 403 no edge, sem erro no log |

---

## 2026-10-21 — Escopo do hub conforme a escrita habilitada (pedido do mcp_hub)

Pedido do hub: a conta `area-associado` nasce só com `ferramentas:ler`, mas a área pedia
`ferramentas:ler ferramentas:escrever` fixo, e o `/oauth/token` respondia 400 `invalid_scope`.
Com isso até as leituras falhariam ao ligar `HUB_MODE=real`.

**Entregue — 🛡️ Sentinela:** `HUB_ESCRITA_HABILITADA` em `app/config.py`, padrão `false`
(fail-closed).

**Entregue — 🔌 Integrador:**
- `app/integracoes/hub.py`: `escopos_do_token()` pede `ferramentas:ler` e só acrescenta
  `ferramentas:escrever` com a flag ligada.
- `exigir_escrita_habilitada()` barra toda chamada `escrita=True` antes da rede, sem pedir nem o
  token; o `hub_stub` obedece à mesma barreira.
- `scripts/check_hub.py` pede o escopo da flag e imprime qual pediu e se a edição está ligada.
- `docs/CONTRATO-HUB.md` atualizado.

**Entregue — ⚙️ Maestro:**
- `exigir_edicao` (`app/api/v1/deps.py`) entra logo depois de sessão e CSRF nas 5 rotas de
  escrita: `PUT /perfil/contato`, `POST /perfil/email`, `POST /perfil/email/confirmar`,
  `POST /perfil/foto` e `DELETE /perfil/foto`. Com a flag desligada a resposta é 404
  `recurso_desligado` (regra 19), sem consumir limite, gerar código, enviar e-mail ou chamar o hub.
- `GET /perfil` ganha `edicao_disponivel`; com ela `false`, `endereco_disponivel` também é `false`.

**Entregue — 🎨 Vitrine:** com `edicao_disponivel=false`, o Perfil fica só de leitura: aviso
para falar com a Central, contato e endereço em lista, sem botões de foto nem "Alterar e-mail".

**Entregue — 📦 Estivador:**
- `.env.example` ganha a flag.
- `docs/CUTOVER.md` ganha a seção "Ligar a edição do cadastro", com a ordem: P-29, depois o
  escopo no hub, depois a flag.
- `docs/ACESSO-CONSTRUCAO.md` passa a permitir `HUB_MODE=real` com a escrita desligada.

**Recebido do hub (2026-10-21):**
- Hub em produção com as 4 ferramentas no ar.
- **P-05 concluída** do lado do hub: credencial de escrita, papel Read + Write em `contact` e
  perfil de segurança de coluna.
- P-02 concluída do lado do hub; o lado da área segue em PENDENCIAS.
- Ensaio contra o CRM real com o contato sintético `8eb5da36-…`: `perfil_consultar` e
  `foto_obter` OK, sem CPF, `endereco_disponivel=false`, `data_filiacao` agora em -03:00 (a área
  já lê só `AAAA-MM-DD`).
- `CanStoreFullImage=False` foi registrado na P-30.

**Pendências:** P-02 em andamento (falta o lado da área); P-05 sai; P-30 atualizada; P-41 nova
(volume para taxa e cota do hub).

**Evidências (2026-10-21)**

| Verificação | Resultado |
|---|---|
| `npm run check` no estágio Node da imagem (typecheck, ESLint com regras de CSP, Vitest) | 47 passaram (1 novo: perfil só de leitura) |
| pytest na imagem, sem banco | 156 passaram (11 de MySQL pulados); 18 novos: escopo por flag, escrita sem rede, stub, mapeamento, 5 rotas × (404 sem hub/limite/e-mail e CSRF primeiro), `edicao_disponivel` |
| pytest com MySQL 8.4 descartável (`sql/000`–`007`) | 167 passaram (integração com a edição ligada) |
| Playwright e2e | não rodado: a mudança visível está coberta pelo Vitest; o e2e de escrita exige `HUB_ESCRITA_HABILITADA=true` no container local |

---

## 2026-10-20 — Verificação pública da carteirinha no visual novo

Pedido do usuário: `/verificar/{token}` ainda estava no layout antigo. A página passa a usar o
visual dos mockups (ADR-0017), com o mesmo `entrada.css` (Sora, paleta, hero navy): à direita,
o resultado no formato da carteirinha digital (gradiente 135°, selo "Verificado", nome, situação
em pílula e "verificado em"); estados "não encontrada" (404) e "indisponível" (503) no mesmo
layout. Continua expondo **só nome, situação e data** (ADR-0014), `noindex`, `no-store`, sem JS
nem estilo inline; `app/publico.py` não mudou. P-24 restrita a stub e erro.

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| pytest (`test_verificacao_publica_no_visual_novo_sem_dado_extra`: 200/404/503, sem inline, script, CRM ou contact_id) | 139 passaram (11 de MySQL pulados) |
| Playwright e2e, 1440 e 390 px (verificação pública com banco real, 0 violações de CSP) | 20 de 20 |
| Capturas 1440 e 390 px (verificado e não encontrada) | conferidas |

---

## 2026-10-20 — `/` volta a levar direto ao Login APM; página de entrada guardada sem rota

Pedido do usuário: quem não tem sessão identificada vai direto ao formulário do Login APM, sem
página de entrada; depois do Sair, o formulário; quem já está logado entra direto. O
redirecionamento normal ao IdP cobre os três casos (com sessão no IdP há SSO; sem ela, o
formulário), então as duas entregas anteriores do dia ("Sair leva direto ao Login APM" e "Entrada
com login silencioso") foram desfeitas: saem `pos_logout`, `sso_tentado`, `silencioso` e o
`prompt=none`. `app/main.py` volta ao comportamento do commit `61e6287` (só a docstring muda).

A página de entrada (`entrada.html`, `entrada.css`, fontes Sora em `app/static/fonts/`) fica
**guardada sem rota**, por decisão do usuário. A correção da corrida do cookie de sessão
(`sessao.py`, `session_guard.py`) continua valendo.

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| pytest (raiz → Login APM; Sair → `/` → Login APM) | 138 passaram (11 de MySQL pulados) |
| Playwright e2e, 1440 e 390 px | 20 de 20 |
| Produção, sem sessão: `minha.apm.org.br` → `login.apm.org.br` ("Entrar — Área do Associado APM") | 3 redirecionamentos, 200 |
| Validação do usuário em produção (entrada, SSO, Sair e visual da área) | testado e aprovado em 2026-10-20 |

---

## 2026-10-20 — Entrada com login silencioso; Sair volta para a página de entrada

Pedido do usuário, com as regras: primeira visita sem login → página de entrada; depois do Sair →
página de entrada; já logado → entra direto na área. A entrega anterior ("Sair leva direto ao Login
APM") veio de uma leitura errada de "página de login" (era esta página de entrada) e foi
substituída: a marca `pos_logout` saiu.

**Entregue (🛡️ Sentinela + ⚙️ Maestro, só na área; IdP sem mudança)**
- `/` sem sessão: tenta o **login silencioso** (`/auth/login?next=/area&silencioso=1` →
  `prompt=none` no IdP, que já suporta: `login_associado/app/oauth_routes.py:313`). Com sessão no
  Login APM, volta com code e entra em `/area`. Sem sessão, o IdP devolve `login_required`; o
  callback grava a marca `sso_tentado` e volta para `/`, que mostra a página de entrada.
- A marca `sso_tentado` (10 min) evita laço com o IdP. O **Sair também a grava**: o IdP acabou de
  encerrar a sessão, então a volta para `/` mostra a entrada sem um desvio inútil.
- No pedido silencioso, só erros do IdP (`idp_*`) viram página de entrada; erros de validação
  (`state`, `iss`, token, persona) seguem com auditoria e página de erro. Botão "Entrar com o
  Login APM" continua interativo (sem `prompt`). `login_ok` registra `silencioso` em `detalhes`.
- Custo aceito: quem chega sem sessão passa por uma ida e volta ao IdP antes da página de entrada.

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| pytest (5 testes novos de login silencioso, sem rede; Sair volta à entrada) | 143 passaram (11 de MySQL pulados) |
| Playwright e2e, 1440 e 390 px (Sair termina na página de entrada) | 20 de 20 |

---

## 2026-10-20 — Sair leva direto ao Login APM

Pedido do usuário: depois de Sair, voltar ao formulário do Login APM, e não à página de entrada.
Decisão (opção A, só na área): o IdP só aceita o `post_logout_redirect_uri` registrado (`/`), então
o logout grava na sessão uma marca de uso único (`pos_logout`, com horário). Quando o IdP devolve o
associado para `/`, a raiz consome a marca e redireciona para `/auth/login?next=/area`; com a
sessão do IdP encerrada, aparece o formulário. Sem marca, ou com a marca vencida (5 min), `/`
mostra a página de entrada. Nenhuma mudança no IdP.

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| pytest (`test_logout_…` com a volta ao login uma vez só; `test_marca_de_logout_vencida_mostra_a_entrada`) | 139 passaram (11 de MySQL pulados) |
| Playwright e2e, 1440 e 390 px (Sair termina em `/auth/login?next=/area`) | 20 de 20 |

---

## 2026-10-20 — Área logada no visual dos mockups da agência (ADR-0017) e corrida do cookie de sessão

Pedido do usuário: a área logada deve seguir os mockups da agência. Decisões: o mockup passa a ser a
referência visual (ADR-0017; CLAUDE.md, regra 13); opção A, ou seja, só o visual das telas que já
existem, sem telas novas e sem dados inventados; menu com ícone + nome.

**Entregue — 🎨 Vitrine**
- **Fonte:** `@fontsource/sora` 5.3.0 no lugar de `@fontsource/figtree` (SPA e landing; OFL em
  `app/static/fonts/OFL-sora.txt`).
- **`tokens.css`:** paleta do mockup com variantes `-texto` medidas para AA (P-22), vidro,
  gradientes, raios. **`base.css`:** fundo com campos de cor estáticos, `.vidro`, botões em
  pílula, tags. **`shell.css`:** trilho de vidro (264 px) com ícone + nome, ativo em gradiente,
  "Meu perfil" com avatar no rodapé; cabeçalho em degradê com máscara (sobretítulo, h1 da rota,
  chamada editorial por rota em `rotas.ts`, busca de vidro, chip do perfil); drawer, nav inferior
  em pílula flutuante, FAB e toast de vidro. **`motion.css`:** 520 ms com intervalo de 90 ms.
- **Início:** hero navy com "Olá, {nome}", tipo · situação da sessão e atalhos para Carteirinha e
  Perfil; nada de valor, agenda ou recomendação sem fonte. **Carteirinha:** cartão em gradiente,
  painel "Sempre com você" (só ações que existem) e 3 cards de uso com texto neutro.
  **Perfil:** duas colunas, card de identidade (foto, nome, CRM, tipo e situação, troca de foto) e
  as seções existentes em vidro.
- Sem sino de notificações, count-up, filtro SVG de refração nem fundo sorteado por JS (ADR-0017).
- Landing `/` alinhada (Sora, paleta, campos de cor).

**Entregue — 🛡️ Sentinela (defeito encontrado no e2e)**
- **Corrida do cookie de sessão:** o middleware (`app/sessao.py`) reemitia o cookie em toda
  resposta, inclusive em `/static/`, a partir da sessão lida no começo da requisição; e o CSRF só
  nascia na primeira leitura de `/api/v1/sessao`. Uma fonte baixada em paralelo podia sobrescrever
  o cookie sem o token, e o PUT seguinte dava 403 ("Sua sessão foi atualizada"), assim como o Sair
  ("Sessão expirada"). Em tese, também podia recriar uma sessão logo depois do logout. O defeito
  existia em produção; a fonte nova o tornou mais frequente.
- Correção: `/static/` não lê nem reemite o cookie (`_PREFIXO_SEM_SESSAO`), e o CSRF nasce no login
  (`store_identity`). Testes novos reproduzem a corrida sem depender de tempo (falham sem a
  correção): `test_csrf_nasce_no_login_e_static_nao_reemite_cookie` e
  `test_static_nao_le_nem_reemite_o_cookie`.
- e2e: o teste de axe passa a medir depois do fim das animações (antes, media o texto ainda
  semitransparente); a largura do trilho passa de 248 para 264.

**Pendências:** P-22 atualizada (pares da paleta nova); P-38 ampliada (fotos dos cards); novas
P-39 (mockups versionados em `docs/mockups/`) e P-40 (`react-router` 6 com 2 avisos moderados,
anteriores a esta entrega).

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| `npm run check` (typecheck, ESLint com regras de CSP, Vitest) | 46 testes passaram, sem alteração nos testes de unidade |
| pytest na imagem, sem banco | 138 passaram (11 de MySQL pulados) |
| pytest com MySQL 8.4 descartável (`sql/000`–`007`, TLS 1.3) | 149 passaram |
| Playwright e2e na imagem `read_only`, 1440 e 390 px, depois da correção da sessão | 9 rodadas: 7 com 20/20; as 2 primeiras após o rebuild com 1 falha cada, mais lentas (2,1–2,3 min contra 1,3) e sem causa identificada (o relatório foi limpo pela rodada seguinte) |
| `evento_log` dessas 9 rodadas | 18 `csrf_recusado`, todos em `/api/v1/uso` por token: exatamente os 2 propositais por rodada; nenhuma recusa indevida, nenhum outro erro |
| axe WCAG 2.1 AA (Início, Benefícios, Carteirinha, Perfil) e violações de CSP | 0 / 0 |
| Capturas 1440 e 390 px (Início, Carteirinha, Perfil, "em construção") | aprovadas pelo usuário para publicação, sem as imagens do pacote de mockups (P-38) |

---

## 2026-10-20 — Página de entrada da Minha APM (tela "Login" do mockup)

Pedido do usuário: dos mockups da agência (`*.dc.html`), só a tela de login entra agora. Decisões
do usuário: a tela vira a **landing de `/` na área**, sem campos, porque a área é RP e não coleta
credenciais (regras 5 e 6). Fica a regra do Login APM (CPF + senha, sem "Manter conectado"). Sem
as imagens do mockup, usamos o logo existente e um hero em gradiente.

**Entregue**
- **`GET /`** (`app/main.py`): sem sessão, renderiza `entrada.html` com `Cache-Control: no-store`;
  com sessão, mantém o `303 → /area`. OIDC, `/auth/*` e sessão não mudaram. A raiz deixa de fazer
  SSO silencioso direto (um clique a mais). Pós-logout cai na landing.
- **`app/templates/entrada.html`** + **`app/static/entrada.css`**: layout do mockup (hero navy à
  esquerda, painel à direita, coluna única abaixo de 900 px). Botão "Entrar com o Login APM"
  (`/auth/login?next=/area`), "Primeiro acesso" (`{issuer}/cadastro`) e "Esqueci a senha"
  (`{issuer}/recuperar-senha`). Sem JS, sem estilo inline, sem `<form>`/`<input>`. A animação de
  entrada fica desligada em `prefers-reduced-motion`.
- **Adaptações do mockup:** Sora (Google Fonts) virou Figtree self-hosted
  (`app/static/fonts/figtree-*.woff2`, OFL em `OFL-figtree.txt`). Paleta do mockup virou tokens
  da spec (cópia comentada de `frontend/src/styles/tokens.css`). Filtro SVG `#lg-refract` e fundo
  sorteado por JS viraram CSS estático. Stats reduzidos a "95 anos" (LA-14; o resto em P-38).
  A nota de privacidade foi reescrita sem prometer um ajuste no Perfil que não existe.
- `app/templating.py`: `entrada.css` no `static_v`. Vhost e Dockerfile sem mudança (`location /`
  já tem `limit_req`).
- Docs: CLAUDE.md (endpoints, páginas Jinja, estrutura), ACESSO-CONSTRUCAO (entrada), P-24 restrito
  a stub/erro/verificar, P-38 nova.

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| pytest na imagem (`test_raiz_mostra_a_entrada_ou_vai_para_a_area`, `test_entrada_serve_css_e_fontes_locais`, logout, CSP) | 136 passaram (11 de MySQL pulados) |
| `scripts/csp_check.py` contra container local | `/` 200 `csp=ok`; resultado conforme |
| Playwright 1440 e 390 px | 0 violações de CSP, 0 erros de console, axe WCAG 2.1 AA sem violações, Figtree carregada, foco visível no 1º Tab; clique no botão leva a `/auth/login` |

---

## 2026-10-20 — Entrada pelo Login APM, sem tela de login própria

Pedido do usuário: a tela de login da área foi remodelada no Login APM, então a área deixa de
ter login próprio e integra com ele. Decisões: qualquer associado entra; a agência usa contatos
de teste no CRM (P-37); `/` vai direto ao Login APM.

**Entregue**
- **IdP** (`login_associado`, `update_client_uris --apply` + UPDATE do `audience`): client
  `area-associado` com `redirect_uri` `https://minha.apm.org.br/auth/callback`, post-logout
  `https://minha.apm.org.br/` e `audience` `https://minha.apm.org.br`. Era o último lugar onde o
  domínio antigo aparecia (o `audience` só entra no access token, que a área descarta).
- **`.env`** (backup `.env.bak-20261020-oidc`): `AUTH_MODE=oidc`, `OIDC_SCOPES` com `carteirinha`,
  **`DEV_STUB_TOKEN` removido** (o token compartilhado com a agência deixou de valer).
- **`GET /`**: sem sessão → `303 /auth/login?next=/area` (→ Login APM, SSO silencioso se já
  logado no IdP); com sessão → `/area`. `home.html` removido. Logout continua encerrando no IdP
  (`/oauth/logout`), que devolve para `/` e, portanto, ao Login APM.
- **Faixa de demonstração:** `GET /api/v1/sessao` ganhou `dados_demonstracao` (verdadeiro com
  `HUB_MODE=stub` ou `SMTP_MODE=stub`); o shell mostra "Ambiente em construção: celular,
  endereço e foto são de demonstração e não vão para o seu cadastro na APM." A faixa de
  `AUTH_MODE=stub` continua só no modo stub (testes).
- Docs: ACESSO-CONSTRUCAO reescrito (entrada pelo Login APM, contas de teste, o que é real e o
  que é demonstração), CUTOVER (pré-requisitos 3, 4 e 6 feitos; passo único só com `APP_ENV`,
  `HUB_MODE` e `SMTP_MODE`), CLAUDE.md e README.

**Pendências resolvidas**
- **P-35** URIs e `audience` do client no IdP.

**Evidências (2026-10-20)**

| Verificação | Resultado |
|---|---|
| pytest (rota `/`, `dados_demonstracao`, CSP) | 135 passaram (11 de MySQL pulados) |
| Build da imagem (`npm run check`) | 46 testes do front passaram (faixa de demonstração, sem faixa no modo normal) |
| `check_oidc` no container | OK: issuer, back-channel, `redirect_uri` novo, escopos com `carteirinha`, JWKS |
| Pela internet: `/` | 303 → `/auth/login?next=/area` → 302 → `login.apm.org.br/oauth/authorize` com `redirect_uri=https://minha.apm.org.br/auth/callback`, escopo `carteirinha`, PKCE S256; o IdP aceita (cai no formulário de login, sem erro) |
| Login ponta a ponta (Playwright, usuário de teste do CRM) | `/` → formulário do Login APM ("Você está entrando em Área do Associado") → senha → `/area` com nome, tipo Efetivo, status Ativo; sessão sem CPF e `stub=false`; faixa de demonstração visível; carteirinha com dados do CRM (UF, status); perfil sem CPF; Sair → IdP → Login APM; `/api/v1/sessao` 401 depois; zero violações de CSP |
| `evento_log` | `login_ok` com `amr=["pwd"]` e `logout`, só HMAC |

Credenciais do usuário de teste não estão em arquivo nenhum. A verificação de "11 dígitos" na
sessão apontou o número do WhatsApp da Central (`config.whatsapp`), não CPF.

---

## 2026-10-19 — `minha.apm.org.br` no ar (construção pública)

O DNS `minha.apm.org.br` (proxied) foi criado pelo usuário, e o domínio passou a ser o definitivo
da área, no lugar de `associado.apm.org.br`. O ambiente foi aberto ao público para a agência de
marketing acompanhar o progresso: qualquer um vê a página inicial e a tela de login de
construção; só entra quem tem o `DEV_STUB_TOKEN`. Atrás do login não há dado real (hub e SMTP
simulados).

**Entregue**
- **Contenção:** antes do vhost novo, o nome caía no `default_server` da 443 do porteiro e abria o
  **Sistema de Parceiros** (`apm_parceiros.conf`). Resolvido com o vhost próprio; a causa geral
  virou P-34.
- **Domínio:** `associado.apm.org.br` → `minha.apm.org.br` em config, `.env.example`, vhost, testes,
  CUTOVER, ACESSO-CONSTRUCAO (reescrito: sem túnel, acesso público com token), CLAUDE.md, README,
  REQUISITOS e ADRs.
- **Vhost público** (`deploy/nginx_porteiro/area_associado.conf.example` → `sites-enabled/`, backup
  `area_associado.conf.bak-dominio-20261019`): sem allowlist, `X-Robots-Tag: noindex, nofollow`,
  403 nos probes internos, `limit_req` por rota, foto com 6 MB só na rota dela.
- **RDS:** `sql/003`–`007` aplicadas e registradas em `schema_migrations` com sha256.
- **`.env`** (backup `.env.bak-20261019-dominio`, 600): `PUBLIC_BASE_URL`, `SESSION_ENC_KEYS` e
  `CARTEIRINHA_HMAC_KEY` novas, `HUB_MODE=stub` e `SMTP_MODE=stub` explícitos. Nenhum valor exibido.
- **Imagem** reconstruída (`DOCKER_BUILDKIT=0`) com as Fases 1, 2a e 2b; container recriado.

**Pendências resolvidas**
- **P-23** implantação das Fases 1 e 2a no ambiente de construção.
- **P-09** escopo `carteirinha` no client do IdP: o registro (`update_client_uris --show`) já o
  permite. Os URIs do client ainda são os antigos (P-35).

**Evidências (2026-10-19)**

| Verificação | Resultado |
|---|---|
| pytest da área com o domínio novo | 133 passaram (11 de MySQL pulados; a suíte com MySQL passou antes da troca) |
| Build da imagem (`npm run check` + Vitest) | 44 testes do front passaram; build ok |
| `db_check` no container contra o RDS | conforme; TLS 1.3; UPDATE só em `associado`, `associado_perfil`, `email_verificacao` |
| `nginx -t` + reload do porteiro | ok, sem `emerg`/`alert` |
| Pela internet: `/`, `/auth/login`, `/health` | 200; `/area` 303 para o login; `/db-health`, `/auth-health`, `/docs` 403; `X-Robots-Tag` em todas |
| Pela internet: jornada do login stub | login 303 → `/area` 200 (SPA, CSP sem inline) → sessão, perfil (sem CPF), carteirinha, verificação pública e QR 200; POST sem CSRF 403; logout 303 |
| Cabeçalhos pela Cloudflare (user-agent de navegador) | CSP com nonce, XFO DENY, nosniff, `no-referrer`, `no-store`, `X-Request-Id` |
| Outros sites do porteiro | parceiros, login, formulario, totalpass 200; app 302 (inalterados) |

Observação: o `scripts/csp_check.py` pela URL pública recebe 403 da **Cloudflare** (bloqueio do
user-agent `Python-urllib`). Não é a aplicação; o mesmo conjunto de cabeçalhos foi conferido
com curl.

---

## 2026-10-19 — Fase 2b: mcp_hub com perfil, contato e foto no CRM (código)

Dois repositórios. Provisão real pendente: P-02 (hub no RDS), P-05 (credencial e papel de
escrita) e, antes de liberar a escrita, P-29 (flows de `contact`). Até lá a área segue com
`HUB_MODE=stub`.

**Entregue no `mcp_hub`** (`SistemasTiAPM/mcp_hub`, `365a531`..`8bb3c43`, regra 1 reescrita)
- **Modelo de escrita** (`365a531`): `EfeitoFerramenta`, `TipoTitular`; o registro recusa escrita
  fora de REST, exportável, com coluna pessoal, sem titular `contact_id`, com `max_linhas ≠ 1` ou
  timeout acima de 30 s. Política: escrita só com **grant exato** (`associado.*` e `*` não liberam).
- **Escopos OAuth e taxa por conta** (`af1662c`, `sql/004`): `ferramentas:ler`/`ferramentas:escrever`
  por conta; o token só leva o que a conta tem; a cada chamada o escopo é intersectado com a
  conta atual (revoga em até 30 s); `chamadas_por_minuto` por conta (1–6000); painel com os dois.
- **Trilha de escrita** (`e1e9df9`, `sql/005`): `auditoria_escrita` com intenção **bloqueante antes**
  do PATCH e resultado depois (`ok`, `erro`, `indeterminado`), só nomes de campos + HMAC dos
  valores, imagem como bytes + sha256; `auditoria_titular_contato`; CHECK de argumentos ampliado
  (contato, telefones, e-mail, endereço, imagem, nome). Painel: auditoria por `contact_id` e
  página `/admin/escritas`. Transporte e escopo checados logo após o catálogo.
- **Conectores** (`84bc998`): `contato_por_id` sem `sol_st_cpf`; foto (`entityimage/$value?size=full`);
  Metadata do endereço (flag `CRM_ENDERECO_HABILITADO`, padrão falso, + 7 atributos de texto
  atualizáveis); conector **`dataverse_escrita`** com credencial própria (client_id diferente do de
  leitura), allowlist, `If-Match: *`, 1 retry em 401/429/503, resposta do CRM nunca repassada,
  envio sem resposta = `EscritaIndeterminada`. `check_conectores` prova o papel de cada credencial.
- **Ferramentas** (`e57f313`): `associado.perfil_consultar`, `contato_atualizar`, `foto_obter`,
  `foto_atualizar`, só REST, titular `contact_id`; UF sempre sigla; CEP gravado só com dígitos;
  409 `endereco_indisponivel` antes de qualquer PATCH; foto JPEG 512×512 ≤ 256 KiB conferida pelo
  SOF; teto de corpo por ferramenta (512 KiB só na foto e só com o escopo de escrita).
- **Docs** (`5ae7e72`): CLAUDE.md, ARQUITETURA, RUNBOOK (ordem obrigatória da provisão, desligar a
  escrita em emergência, LGPD por CPF e por contact_id), checklist de ferramenta de escrita.
- **Correções encontradas no caminho:** `scripts/db_check.py` contava qualquer erro como recusa
  (o UPDATE de prova em `auditoria_titular` dava 1054 e escondia um UPDATE concedido); agora só
  1142 vale. Negação 404 devolvia o motivo real em `erro` (permitia enumerar o catálogo); agora
  é sempre `ferramenta_inexistente` (`8bb3c43`).

**Entregue na área** (`fe97d8f`)
- `docs/CONTRATO-HUB.md` reescrito com o implementado (endereço no padrão do lead, erros 409/413/504).
- `hub.py`: UF só em sigla (antes "São Paulo" virava "SÃ"); `endereco_disponivel` fail-closed;
  409; `HUB_TIMEOUT_ESCRITA` (30 s, acima dos 25 s do hub).
- Perfil: sem disponibilidade, a tela mostra só o aviso e o endereço nunca é enviado; PUT com
  endereço sabidamente indisponível → 409 sem chamar o hub; e-mail novo limitado a 100.
- `scripts/check_hub.py`: token com os dois escopos e perfil de um contact_id de teste, sem
  imprimir valores; "sem cpf" lido da resposta crua.

**Pendências resolvidas**
- **P-28** extensão do mcp_hub (em código; provisão em P-02/P-05).
- **P-03** taxa e cota por conta de serviço (em código: `chamadas_por_minuto` novo, `cota_pii_diaria` já existia por conta).
- **P-04** parcial: `contato_por_id` e as 4 ferramentas por `contact_id` (segue aberta para as demais).

**Evidências (2026-10-19)**

| Verificação | Resultado |
|---|---|
| pytest do hub na imagem (`tests/` com MockTransport para Entra/Dataverse) | 156 passaram |
| Ensaio MySQL 8.4 descartável: hub `sql/000`–`005` com linhas antes de 004/005 | ok; `apm_mcp_hub` com INSERT nas trilhas novas e 1142 em UPDATE/DELETE; 3819 nos CHECKs novos (fase, campos, HMAC, argumentos com `contact_id`/imagem, escopos vazios, taxa 0) |
| ALTER do CHECK com linha antiga violadora | falhou inteiro (3819), CHECK antigo mantido; reaplicado depois de tratar a linha |
| `db_check` do hub contra o ensaio | OK; com UPDATE concedido em `auditoria_titular` acusa `UPDATE PERMITIDO` (antes passava) |
| Trilha real no ensaio (`registrar_intencao`/`chamada`/`resultado`) | argumentos só com HMAC; titular por contato gravado; intenção sem resultado aparece `indeterminado` |
| Ponta a ponta: hub real + MySQL, sem Dataverse | token com os 2 escopos; conta só-leitura pedindo escrever → `invalid_scope` (evento `token_escopo_negado`); `contato_atualizar` → 503 `fonte_nao_configurada` com intenção + resultado `erro` + titular; curinga sem escopo → 404 `ferramenta_inexistente`; foto 600 KiB e leitura 600 KiB → 413; `/mcp` `tools/list` sem nenhuma ferramenta da área; log do hub sem segredo, contact_id ou telefone |
| `scripts/check_hub.py` da área contra esse hub | token ok; perfil 503 `fonte_nao_configurada` (esperado sem credencial do CRM) |
| pytest da área com MySQL 8.4 real (000–007) | 144 passaram |
| Vitest + typecheck + ESLint + build do front | 44 passaram; build ok |

Não verificado aqui (fica para a provisão): Dataverse real, papel de escrita, foto no CRM
(P-30), campos do endereço (P-31). O e2e Playwright não foi rodado nesta fase (mudança de UI
restrita ao bloco do endereço, coberta no Vitest). Observação aberta: P-33.

---

## 2026-10-17 — Fase 2a: perfil e carteirinha na área (código)

Implantação no ambiente de construção pendente (P-23). Dados reais de contato e foto dependem
da Fase 2b no mcp_hub (P-28): até lá `HUB_MODE=stub`. A carteirinha já usa dados reais do CRM
pelo escopo `carteirinha` do Login APM.

**Entregue**
- **Identidade:** escopo `carteirinha` pedido por padrão; tipo, situação, CRM, UF, nº de contato
  e filiação lidos do userinfo; `auth_time` do IdP na sessão para o step-up.
- **Perfil** (`/area/perfil`, tela nova): cadastro somente leitura; contato e endereço com
  validação (DDD, celular, CEP, UF) gravados só depois do CRM confirmar; cache com degradação
  "desatualizado" quando o hub cai.
- **Troca de e-mail** com login recente no IdP e código de 6 dígitos no novo endereço, com aviso
  ao endereço antigo (ADR-0015).
- **Foto:** upload lido só depois de sessão, CSRF e limites; tipo pelos bytes mágicos; teto de
  pixels contra bomba de descompressão; recodificação sem metadados; 512 px para o CRM e
  miniatura de 128 px no avatar; remoção.
- **Carteirinha** (`/area/carteirinha`): cartão da spec, QR em SVG servido como imagem,
  Compartilhar com cópia do link (validade omitida, LA-04). **Verificação pública**
  `/verificar/{token}` com nome, situação e "verificado em", `noindex` e limite de 2 r/s.
- **Integrações:** cliente do mcp_hub (`app/integracoes/hub.py`) e simulado (`hub_stub.py`),
  envio de e-mail por SMTP/STARTTLS (`app/integracoes/email.py`), contrato em `docs/CONTRATO-HUB.md`.
- **Banco:** `sql/006_associado_perfil`, `sql/007_email_verificacao` (UPDATE por tabela); allowlist
  do `db_check` atualizada.
- **Infra:** Pillow 13.0.0 e segno 1.6.6; vhost com `client_max_body_size 6m` só na rota da foto e
  zona `area_verificar`.

**Pendências resolvidas**
- **P-20** cadastro sem tipo ou situação: recusa o login com 403 `persona_incompleta` (ADR-0016).

**Evidências (2026-10-17)**

| Verificação | Resultado |
|---|---|
| pytest com MySQL 8.4 real (migrações 000–007) | 135 passaram |
| pytest sem banco | 125 passaram, 10 de integração pulados |
| Vitest | 42 passaram |
| Playwright e2e na imagem real `read_only`, 1440 e 390 px | 20 de 20 |
| Lighthouse em Perfil e Carteirinha, autenticado | acessibilidade 100 e boas práticas 100 nas duas |
| axe (WCAG 2.1 AA) em Início, Benefícios, Carteirinha e Perfil | 0 violações |
| Varredura de CPF em `evento_log`, `evento_uso` e `associado_perfil` | 0 ocorrências |
| `db_check` (3 grants de UPDATE por tabela) e `csp_check` | conforme / conforme |
| `nginx -t` do vhost | sintaxe ok |

## 2026-10-17 — Fase 1: fundação da Minha APM (código)

Implantação no ambiente de construção pendente: P-23 (migrações no RDS, `SESSION_ENC_KEYS`,
rebuild, vhost). O container de construção segue com o esqueleto anterior até lá.

**Entregue**
- **SPA React 18 + Vite 8 + TypeScript** em `frontend/`: shell da spec (sidebar 248 px, header
  com busca, drawer acessível, bottom-nav de 5 abas, botão "Central APM", toast único, faixa do
  stub), 11 rotas reais em `/area/*` (sem `localStorage`), tokens da spec em
  `src/styles/tokens.css`, ícones SVG próprios, movimento com `prefers-reduced-motion` e
  `ANIMATIONS`. Páginas das fases 2 a 8 como "em construção".
- **Backend:** `app/sessao.py` (cookie cifrado Fernet, ADR-0011), `app/csrf.py` (header
  `X-CSRF-Token` + `Sec-Fetch-Site`/`Origin` + `Content-Type`), `app/spa.py`, `app/flags.py`,
  `app/uso.py` (catálogo fechado de 36 ações), `app/api/v1/{sessao,uso}.py`, contrato único de
  erro (`app/api/erros.py`), 401 JSON na API, CSP final com `CSP_IMG_HOSTS`,
  `Cross-Origin-Opener-Policy`, `immutable` só para assets 200, login stub com persona,
  registro de acesso em `associado`.
- **Banco:** `sql/003_feature_flag`, `sql/004_evento_uso`, `sql/005_associado` (UPDATE só em
  `associado`); `scripts/db_check.py` com allowlist de UPDATE (ADR-0004); `scripts/csp_check.py`.
- **Infra:** Dockerfile multi-stage (estágio `node:24` roda typecheck, lint e testes antes do
  build; imagem final sem Node), `.dockerignore`/`.gitignore`, vhost com zonas `area_api` e
  `area_static`, `.env.example` com as variáveis novas.

**Pendências resolvidas**
- **P-14** fontes Figtree/JetBrains Mono: `@fontsource` (OFL, `frontend/LICENSES.md`), só
  latin/latin-ext, `font-display: swap`, servidas como arquivo (sem `data:`).
- **P-17** cookie cifrado: ADR-0011 aceita e implementada.
- **P-18** defeito `html.js .alert { display:none }`: `boot.js` e a regra removidos; faixa do
  stub e erros voltam a aparecer.

**Evidências (2026-10-17)**

| Verificação | Resultado |
|---|---|
| pytest (backend, também dentro da imagem final) | 88 passaram |
| Vitest (front) | 36 passaram |
| Playwright e2e na imagem real, `read_only`, 1440 e 390 px | 16 de 16 |
| axe (WCAG 2.1 AA) em Início, Benefícios e Carteirinha | 0 violações |
| Lighthouse acessibilidade nas mesmas 3 rotas, autenticado | 100, 100, 100 |
| Violações de CSP durante o e2e | 0 |
| Migrações 000–005 num MySQL 8.4.11 descartável, como `apm_area` via TLS 1.3 | aplicadas; DELETE e UPDATE fora da allowlist recusados (1142); CHECKs recusam CPF e GUID inválido (3819) |
| `db_check` / `csp_check` contra as instâncias de teste | conforme / conforme |
| `nginx -t` do vhost (nginx 1.31.0, includes reais do porteiro) | sintaxe ok |
| Bundle inicial | JS 60 kB gz, CSS 4 kB gz (meta RNF-12: 250 kB) |

**Descobertas registradas:** P-22 (7 pares de cor da spec abaixo de AA; variantes `-texto`
criadas), P-23, P-24, P-25, P-26.

## 2026-10-17 — Fase 0: documentação de base

- **Requisitos consolidados** em [REQUISITOS-minha-apm.md](REQUISITOS-minha-apm.md): requisitos
  funcionais por tela (inclui as telas novas Perfil e Minhas solicitações), não funcionais,
  integrações por fonte, modelo de dados lógico, máquina de estados das solicitações, catálogo de
  eventos de uso, campos editáveis do perfil, feature flags, lacunas da spec e rastreabilidade.
- **14 ADRs** em [adr/](adr/), uma por decisão D-01..D-14, com índice em [adr/README.md](adr/README.md).
  A ADR-0011 (cookie cifrado) fica como Proposta até P-17.
- **Backlog** em [PENDENCIAS.md](PENDENCIAS.md) com dono, prioridade e fase bloqueada, mais o
  roteiro das fases 1 a 8.
- **CLAUDE.md** atualizado com a stack nova (SPA React + Vite, mcp_hub, cache do site, jobs), as
  regras 13 a 21, o subagente Integrador e o fast-path do front.
- **README.md** com a seção de documentação e o mapa dos novos docs.

## 2026-10-16 — Levantamento de requisitos e decisões de arquitetura

- **Levantamento** com três frentes de exploração:
  - spec × esqueleto: inventário de 24 ações, contrato de dados por fonte, 19 conflitos entre a
    spec e as regras do projeto, lacunas;
  - Dynamics 365: integrações existentes nos projetos irmãos, autenticação, entidades e campos do
    CRM e do F&O, identidade cruzada, módulos reutilizáveis (`mcp_hub/app/connectors/`);
  - TotalPass, site WordPress, IdP e infraestrutura comum.
- **Decisões do usuário** D-01..D-10: SPA React + Vite; D365 via mcp_hub para leitura e escrita;
  solicitações em MySQL próprio com espelho no CRM; UPDATE por tabela sem DELETE; foto em
  `contact.entityimage`; site WordPress lido direto do MySQL `portal_apm` com cache local; flags
  desligadas para patrocínio e fatura de valor; TotalPass via hub e deep-link; parceiros sob demanda.
- **Recomendações técnicas** D-11..D-14 (Sentinela): cookie cifrado, `evento_uso` em transação
  própria, CSP sem inline, `contact_id` como chave de integração.
- **Plano de arquitetura** por fases, aprovado. Evidência: `/home/ubuntu/.claude/plans/resilient-strolling-rossum.md`.

## 2026-10-01 — Repositório GitHub e deploy key

- Remoto `origin` em `git@github-area-associado:SistemasTiAPM/area_associado.git`
  (<https://github.com/SistemasTiAPM/area_associado>), branch `main` rastreando `origin/main`.
- Deploy key ed25519 exclusiva (`~/.ssh/id_ed25519_area_associado`, fingerprint
  `SHA256:av8tq8PaJS2sPVeZAZExLuD2MWJDC9l2NnLAaj0BlmA`) com write access, alias
  `github-area-associado` com `IdentitiesOnly yes` em `~/.ssh/config`.
- Evidência: `ssh -T git@github-area-associado` autentica como `SistemasTiAPM/area_associado`;
  primeiro push de `0607974`.

## 2026-10-01 — Spec de interface importada

- [SPEC-minha-apm.md](SPEC-minha-apm.md): protótipo navegável da Comunicação Encantada, 9 telas,
  tokens visuais, 21 componentes, contrato de dados e critérios de aceite.

## 2026-10-01 — Estrutura inicial (commit `0607974`)

- **RP OIDC** do `login_associado` (`app/oidc.py`): Authorization Code + PKCE S256, client
  confidencial `client_secret_basic`, `validate_id_token` com RS256 fixo, `iss`/`aud`/`azp`/`nonce`
  em tempo constante, `exp`/`iat`/`auth_time` obrigatórios, JWKS com refetch único por `kid`,
  userinfo fail-closed (503 → sem sessão; `sub` divergente → recusa).
- **Back-channel** pela rede Docker (`http://login_associado:8000` com `Host: login.apm.org.br`),
  sem hairpin pela Cloudflare.
- **Sessão** em cookie assinado (`same_site=lax`, teto absoluto), sem CPF completo e sem tokens;
  `safe_next` contra open redirect (`app/session_guard.py`).
- **Login stub** de construção (`AUTH_MODE=stub`), proibido em produção pelo validador do
  `Settings`, com `DEV_STUB_TOKEN` ≥ 32 e `amr=["stub"]`.
- **Banco:** schema `area_associado` e usuário `apm_area` com `REQUIRE SSL` e grants
  `SELECT, INSERT, EXECUTE` (`sql/000`); `schema_migrations` com sha256 (`sql/001`); `evento_log`
  append-only com CHECK contra segredo e CPF em `detalhes` (`sql/002`); TLS verificado no driver
  com o bundle do RDS.
- **Auditoria** (`app/audit.py`): HMAC de `sub`/IP/UA, filtro de chaves proibidas, nunca derruba
  a resposta.
- **Cabeçalhos:** CSP com nonce, `X-Frame-Options`, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy`, HSTS em produção, `X-Request-Id`.
- **Scripts:** `scripts/db_check.py` (usuário, TLS, grants) e `scripts/check_oidc.py`
  (discovery, JWKS, client).
- **Testes:** `tests/test_config.py`, `tests/test_guard.py`, `tests/test_oidc.py` com IdP e JWKS
  mockados, sem rede.
- **Infra:** Dockerfile `python:3.12-slim` com uid 10001; compose `read_only`, tmpfs `/tmp`,
  `cap_drop ALL`, `no-new-privileges`, 400M, sem `ports:`; vhost de exemplo para o
  `nginx_porteiro` com zonas `area_publico` e `area_auth` e 403 nas rotas internas.
- **Docs:** [PROVISIONAMENTO.md](PROVISIONAMENTO.md), [CUTOVER.md](CUTOVER.md),
  [ACESSO-CONSTRUCAO.md](ACESSO-CONSTRUCAO.md).

---

## Contexto externo relevante (outros projetos)

Não são entregas deste repositório, mas condicionam o trabalho aqui.

- **2026-10-16** — `mcp_hub` criado em `/home/ubuntu/mcp_hub` (catálogo de leitura sobre CRM, ERP,
  TotalPass, filiação e parceiros; REST `/api/v1/ferramentas`; OAuth `client_credentials`).
  Ainda **não provisionado** (P-02).
- **2026-10-14** — client `portal-mbe` registrado no IdP; o app registration do Dataverse que vazou
  no git do portal é compartilhado com o appapm e tem rotação pendente (fora deste projeto).
- **2026-09-10** — senha do usuário `portal_apm` rotacionada no appapm; o grant continua aberto a
  qualquer origem e sem TLS (P-07).
- **2026-09-09** — `apm_totalpass` migrado da Locaweb para o RDS `mysql-producao`.
