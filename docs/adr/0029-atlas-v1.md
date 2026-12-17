# ADR-0029: Atlas de anatomia — v1: texto descritivo, navegação entre estruturas, apontamento de erro e item de menu

- **Status:** Aceita (a abertura a todos os associados depende do parecer jurídico, P-91)
- **Data:** 2026-12-17
- **Decisores:** Sistemas TI (William) · Claude Code (Vitrine/Sentinela/Integrador/Maestro/Atlas/Estivador)
- **Relacionadas:** ADR-0028 (prova de conceito; esta ADR muda parte dela, sem substituí-la), ADR-0004
  (privilégios por tabela), ADR-0012 (`evento_uso`), ADR-0013 (CSP sem inline), ADR-0014 (`contact_id`, CPF
  nunca), ADR-0020 (limite por contagem no banco), ADR-0025 (direitos do titular). Fontes e licenças em
  `ferramentas/atlas/fontes/FONTES.md`; operação em `docs/ATLAS.md`.

## Contexto

A prova de conceito (ADR-0028) está no ar desde 16/12/2026. O William mediu no mesmo dia, em aparelho
real: computador a 60 quadros/s com a primeira imagem em 343 ms; Android a 89 quadros/s no Wi-Fi (812 ms) e
a 74 quadros/s na rede móvel com 7 sistemas no nível detalhado (1,36 milhão de triângulos); iPhone no Wi-Fi
com a primeira imagem em 966 ms e 29 quadros/s com 3 sistemas leves. O 3D aguenta. Falta um número: o
iPhone com todos os sistemas ligados.

O que a prova não tinha é o que faz um atlas ser consultado: a ficha só trazia nome e sistema, não havia
texto nem navegação entre estruturas, o modelo abria no nível leve e a página era um painel de teste.

Decisões do William em 16/12/2026 que esta ADR registra:

- **Qualidade antes de critério técnico.** Entregar ao associado o melhor; tamanho de download e rede
  deixam de ser trava. Continuam valendo o que o associado sente (aba que recarrega, tela travada),
  segurança e licença.
- **Mesma linha de raciocínio do EasyAnat** (informação estruturada, tela que reage), sem copiar texto,
  anotação nem tela de lá.
- **Texto descritivo:** Wikipédia em português e, para o que só existe em inglês, artigo traduzido, com a
  tradução marcada.
- **Público:** todos os associados, item no menu lateral depois de "Notícias e ciência".
- **Erros apontados:** lista própria do atlas, sem caso no CRM.

## O que muda em relação à ADR-0028

| ADR-0028 | v1 |
|---|---|
| Metas "corpo inteiro ≤ 40 MB" e "primeira imagem em 4G ≤ 5 s" | saem; o critério passa a ser fluidez e estabilidade no aparelho |
| "O atlas não guarda nada por associado" (item 9) | passa a guardar **só** o erro que o associado decide apontar |
| "Nada do que foi consultado é registrado" (item 9) | **mantido**: os eventos de uso levam o sistema, nunca a estrutura nem o termo buscado |
| "Sem movimento automático" (item 10) | movimento só em resposta a uma ação do associado (voo da câmera até a seleção), respeitando `prefers-reduced-motion` |
| Fora dos menus (item 8) | no menu lateral; a flag `atlas_anatomia` continua sendo a chave de abertura |
| "O backend não muda" (item 5) | uma rota nova, só para o apontamento de erro; os ativos continuam arquivos estáticos |
| Endereços de licença como texto (item 7) | `pt.wikipedia.org`, `en.wikipedia.org` e `creativecommons.org` entram na allowlist de links externos |
| Ativos gerados antes do build, sem conferência (P-94) | o build falha se os ativos estiverem ausentes ou diferentes do manifesto versionado |

**A CSP não muda** (ADR-0013): sem WASM, `blob:`, inline nem CDN. `scripts/csp_check.py` segue inalterado.

## Decisão

### Conteúdo (pipeline offline)

1. **Texto descritivo da Wikipédia, capturado com data e revisão fixada.** `capturar_wikipedia.py`
   (biblioteca padrão, três hosts fixos, sem seguir redirecionamento, cliente com nome genérico) grava em
   `ferramentas/atlas/fontes/` os artigos ligados a cada conceito pelo Wikidata e a introdução de cada
   artigo, com `pageid`, `revid` e data. A página do atlas e o pipeline de todo dia **nunca** falam com a
   Wikipédia nem com o Wikidata: leem só o que foi capturado.
2. **Tradução versionada, nunca feita no build.** Os artigos que só existem em inglês foram traduzidos uma
   vez e a tradução fica em `ferramentas/atlas/conteudo/traducoes-en-pt.json`, uma entrada por `revid`. O
   pipeline não chama serviço de tradução e **falha** se um artigo capturado não tiver tradução. Na ficha,
   o trecho leva "Tradução automática do inglês, em revisão".
3. **Camada da APM** (`conteudo/apm.json`, nasce vazia): nome ou texto corrigido pela área científica, por
   identificador. Sempre prevalece sobre a fonte aberta e sai marcado como revisto pela APM.
4. **Texto herdado é dito como herdado.** Quase sempre o artigo é o do conceito sem lado ou do grupo
   ("fêmur" para "fêmur esquerdo"). Quando o texto é de outro nó, a ficha diz de qual.
5. **Arquivo próprio para os textos**, `descricoes-pt.json`, sob CC BY-SA 4.0, com atribuição e nota de
   alterações dentro. Cada texto aponta para a revisão exata do artigo e para o histórico de autores. O
   texto de terceiros entra na tela sempre como texto, nunca como HTML, e os endereços são montados pela
   página só com o idioma e números (`oldid`, `curid`): nenhuma URL vem pronta do arquivo.
6. **Hierarquia para navegar.** `indice.json` passa à versão 2, com os conceitos das árvores "parte de" e
   "tipo" do BodyParts3D, antes usados só para classificar.
7. **Os tetos do pipeline e da página são os mesmos, e conferidos.** Texto e número de parágrafos têm o
   mesmo limite dos dois lados; o pipeline para se passar dele, e um teste do front roda os validadores da
   página contra os ativos gerados, no build. (O primeiro e2e achou o motivo: dois artigos com lista de 13
   linhas contra um teto de 12 faziam a página recusar o arquivo inteiro.)
8. **Nível `maximo` não foi gerado.** O nível detalhado já é 42 % dos triângulos da origem com erro de
   simplificação de 0,003; o nível sem simplificação teria perto de 7 milhões de triângulos e 75 MB. A
   comparação lado a lado prevista no plano não foi feita; fica em aberto e só vale para computador.

### Experiência

9. **Ficha completa:** nome em português, latim e inglês, lado, apelidos, "Parte de" em trilha clicável,
   "Tipo", "Contém", texto descritivo com a fonte e a origem do nome. Regiões e classes ("Coxa") também são
   selecionáveis e destacam todas as estruturas que contêm.
10. **O endereço da estrutura vai no fragmento da URL** (`/area/atlas#e=FMA24475&s=esqueleto,musculos`),
    e não no caminho, como o plano previa. Dois motivos: o shell reage a troca de caminho (rola ao topo,
    remonta o conteúdo e registra uma visita), o que destruiria a cena 3D a cada seleção; e **o fragmento
    nunca é enviado ao servidor**: nem o log de acesso sabe qual estrutura foi consultada. Recarregar,
    voltar e compartilhar levam ao mesmo ponto. Nada em `localStorage`. O fragmento é tratado como entrada
    não confiável: identificador e sistemas fora do formato ou desconhecidos são ignorados, com aviso.
11. **Qualidade por padrão.** Cada sistema abre no nível leve e sobe sozinho para o detalhado, dentro de
    um orçamento de triângulos por classe de aparelho (computador sem limite; tablet 2,0 milhões; celular
    1,5 milhão, medido; iOS 0,9 milhão até a medição). Se o navegador perde o contexto gráfico, a página
    recria a cena uma vez, só no nível leve e sem perder a seleção; na segunda perda fica sem o modelo, e
    a busca, a lista e as fichas continuam.
12. **Acabamento.** Material com brilho suave e luz de ambiente gerada na placa de vídeo (sem textura e sem
    arquivo novo). Se o aparelho ficar abaixo de 24 quadros/s por dois segundos de arrasto, cai sozinho
    para o material simples da prova. Raio X: com algo selecionado, o resto fica translúcido.
13. **Tudo por texto também.** Busca (nome, apelido, latim, inglês), listas e teclado fazem o mesmo que o
    modelo; ao selecionar, o foco vai para a ficha. Aviso fixo: "Conteúdo para estudo. Não orienta conduta.
    Nomes e textos em revisão."

### Apontar erro

14. **Tabela `atlas_apontamento` (`sql/020`), só INSERT para a aplicação.** Estrutura (identificador FMA),
    tipo (nome, texto, modelo, outro), comentário opcional de até 500 caracteres e a versão do conteúdo
    que a pessoa via. Sem GRANT novo, fora de `TABELAS_COM_UPDATE`, sem CPF; a chave é `contact_id`.
15. **`POST /api/v1/atlas/apontamentos`**, na ordem sessão → CSRF → flag (404 `recurso_desligado`) →
    limite. Limite por contagem no banco, na transação da gravação (ADR-0020): 10 por associado em 24 h e
    1 por estrutura e tipo em 24 h (429 `limite_negocio`); antes disso, 20 por minuto em memória (429
    `limite_taxa`). Sem a `sql/020` aplicada, 503 `recurso_indisponivel`, e o resto do atlas funciona.
16. **O comentário é dado do titular.** Entra na exportação (`apontamentos_atlas`), é apagado na
    anonimização (`scripts/anonimizar_titular.sql`) e tem prazo em `docs/RETENCAO.md` (24 meses,
    **proposta a confirmar com o encarregado**, P-98).
17. **Quem lê é a área científica**, por `scripts/atlas_apontamentos.sql`, rodado pelo operador, até
    existir a triagem no backoffice (Onda 6). A consulta não mostra quem apontou.
18. **Eventos de uso sem a estrutura.** `atlas_estrutura_ver` (sistema e por onde chegou),
    `atlas_buscar` (quantidade de resultados), `atlas_sistema_alternar` e, do servidor,
    `atlas_erro_apontar` (só o tipo). O catálogo recusa `entidade_id` diferente de `/area/atlas` nas ações
    do atlas: o identificador da estrutura não entra por essa porta.

### Empacotamento

19. **Ativos na imagem, conferidos no build** (fecha a P-94). `frontend/atlas-esperado.json`, versionado,
    é a cópia do manifesto que deve estar em `frontend/public/atlas/`; o `npm run build` confere tamanho e
    sha256 de cada arquivo e falha se faltar, sobrar ou diferir. `scripts/deploy.sh` gera os ativos quando
    não batem e aborta se a geração não reproduzir o versionado. Deploy e rollback seguem atômicos. O
    arquivo fica em `frontend/` (e não em `ferramentas/atlas/`, como o plano dizia) porque `ferramentas/`
    está fora do contexto do build.
20. **Abertura = ligar a flag, depois do parecer jurídico** (P-91), que passa a cobrir também o texto da
    Wikipédia e a tradução. Até lá a flag só é ligada em janela de teste.

## Consequências

### Positivas
- O associado lê o que a estrutura é, de onde veio o texto, e navega para o que a contém e o que ela contém.
- O que foi consultado continua fora de qualquer registro, agora também fora do log de acesso.
- Erro de conteúdo tem canal próprio, com a versão vista, sem abrir caso no CRM.
- Imagem sem atlas, ou com atlas diferente do versionado, deixa de ser possível.

### Negativas / riscos
- **Texto médico de fonte aberta e tradução automática sem revisão prévia** (decisão do William, com
  aviso). Mitigação: revisão fixada, origem visível em cada ficha, camada da APM, botão de apontar erro.
- **Mais conteúdo CC BY-SA dentro da área logada:** aumenta o peso da P-91.
- **Cobertura parcial:** 1.013 das 1.658 estruturas têm texto (61,1 %); 645 ficam sem (fila da área
  científica, `relatorio-textos.json`). O plano estimava 951 com texto; a captura achou mais artigos.
- **Primeira superfície de escrita do atlas:** uma rota e uma tabela, com os limites acima.
- **Bundle inicial maior:** 255 kB (82 kB comprimido), contra 238 kB na prova. O empacotador juntou ao
  pedaço inicial os componentes que a tela do atlas passou a compartilhar com Ajuda e Solicitações. O
  teto da RNF-12 é 250 kB **comprimido**; segue com folga.
- **Pedaço do atlas:** 693 kB (176 kB comprimido), carregado só na rota.
- **Arquivo trocado sob endereço antigo.** O servidor ignora o `?v=`: depois de um deploy que mude os
  ativos, quem ainda tiver o manifesto antigo recebe o arquivo novo sob o endereço antigo. A página recusa
  (confere o sha256) e mostra erro até recarregar. Por isso a regra de cache da borda não pode guardar o
  `manifesto.json` (P-95).

### Obrigações decorrentes
- Recapturar a Wikipédia é decisão, não rotina: muda o texto publicado e pede tradução nova para o que
  mudou em inglês. O `TA2.csv` do Z-Anatomy continua sem recaptura depois de 31/12/2026 (ADR-0028).
- Mudar teto de texto ou de parágrafos: no pipeline e na página, juntos.
- Operador: aplicar a `sql/020` (`docs/PROVISIONAMENTO.md` §2.11); P-91 antes de abrir; P-98 (retenção);
  medir o iPhone com tudo ligado (P-97), o que fixa o orçamento de triângulos do iOS.

## Números da geração de 17/12/2026

| Medida | Valor |
|---|---|
| Estruturas / conceitos de navegação | 1.658 / 1.545 |
| Nome próprio em português | 1.081 (65,2 %); 195 só do grupo; 382 só em inglês |
| Texto descritivo | 1.013 (61,1 %): 641 do artigo em português, 107 do grupo em português, 239 traduzidos, 26 do grupo traduzidos; 645 sem texto |
| Artigos usados | 648 (484 em português, 164 em inglês traduzidos) |
| Arquivos de dados | `indice.json` 263 kB, `termos-pt.json` 198 kB, `descricoes-pt.json` 364 kB |
| Malhas | inalteradas: leve 9,0 MB, detalhado 27,8 MB (26 arquivos) |

## Alternativas rejeitadas

- **Estrutura no caminho da URL** (`/area/atlas/FMA…`). Remontaria a cena a cada seleção e levaria o
  identificador ao servidor e ao log de acesso.
- **Buscar o texto na Wikipédia em tempo de execução.** Abriria a CSP para terceiro, deixaria o conteúdo
  mudar sem revisão e contaria ao terceiro o que o associado consulta.
- **Traduzir no build ou na tela.** Texto diferente a cada geração e dependência de serviço externo.
- **Apontamento como caso no CRM.** Decisão do William: lista própria; erro de conteúdo não é atendimento.
- **Guardar a última estrutura vista por associado.** Seria registrar a consulta; o endereço resolve.
- **Esperar a revisão científica antes de publicar os textos.** Decisão do William: rascunho com aviso.
- **Forçar a divisão antiga do bundle** (`manualChunks`). O ganho seria de 6 kB comprimidos na primeira
  visita, com configuração a manter; não vale.
