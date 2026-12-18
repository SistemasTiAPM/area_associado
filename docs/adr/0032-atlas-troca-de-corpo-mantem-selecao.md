# ADR-0032: Atlas de anatomia — trocar de corpo mantém o que estava selecionado

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Sistemas TI (William) · Claude Code (Vitrine, Sentinela)
- **Relacionadas:** ADR-0031 (corpo feminino parcial; **esta ADR muda só o que o item 7 dela diz sobre a troca de
  corpo**), ADR-0029 (endereço no fragmento), ADR-0028 (nada do que é consultado é registrado).

## Contexto

A ADR-0031 pôs o corpo feminino como segundo corpo do atlas e decidiu que trocar de corpo recomeçava a tela: os
sistemas ligados e a estrutura aberta eram descartados, e o outro corpo abria com os sistemas padrão dele. O
motivo era simples: os dois corpos vêm de fontes diferentes, com sistemas e identificadores próprios.

Com o corpo feminino no ar (deploy `13b34bcf`, 18/12), o William testou e pediu o contrário: ter as duas opções
de corpo **sem retirar o que já está selecionado**, deixando a pessoa livre para escolher o que quer ver. Quem
liga vários sistemas e troca de corpo quer comparar a mesma região, não recomeçar.

Os dados permitem: 7 sistemas têm o mesmo identificador nos dois corpos, os demais têm correspondência clara
(artérias e veias ↔ vasos; urinário e genital ↔ os dois sistemas do feminino), e 111 identificadores de
estrutura ou grupo existem nos dois (o fêmur, a tíbia, a patela, discos intervertebrais, músculos papilares).

## Decisão

Continua **um corpo por vez**. Ao trocar pelo seletor, o outro corpo abre com o que corresponde ao que estava
selecionado (`frontend/src/atlas/correspondencia.ts`):

1. **Sistema ligado liga o correspondente.** Tabela fixa na página: ossos → ossos e joelhos; artérias e veias ↔
   vasos; urinário e genital ↔ sistema urinário e sistema genital; glândulas, baço e linfáticos ↔ baço e timo; os
   de mesmo identificador (coração, digestório, respiratório, nervoso, sentidos, pele), diretamente. Sistema fora
   da tabela vale pelo mesmo identificador, se o destino tiver.
2. **O que só um corpo tem volta como estava.** Músculos e "outras estruturas" (masculino), mamas e placenta
   (feminino) não dependem do outro corpo: voltam como estavam na última vez naquele corpo, nesta visita; na
   primeira vez, vale o padrão do corpo. Ida e volta não perdem nada.
3. **A estrutura aberta continua aberta** se o mesmo identificador existir no outro corpo, com o sistema dela
   ligado. O índice do destino é baixado antes de montar o endereço, para isso ser decidido com certeza.
4. **O que não pôde acompanhar é dito**, na tela e a leitores de tela: os sistemas sem correspondente e a
   estrutura que não existe no outro corpo. Não é tratado como endereço quebrado.
5. **Quem não mexeu em nada** (endereço sem sistemas nem estrutura) abre o outro corpo no padrão dele, como
   antes, ou como o deixou nesta visita.

O que **não** muda: um corpo por vez na cena; o seletor, o aviso do corpo parcial e os créditos; o endereço no
fragmento (o destino da troca é um endereço comum, `#c=f&e=…&s=…`, que recarrega e compartilha igual); a lembrança
dos sistemas por corpo vive só na memória da página durante a visita (nada em `localStorage`, nada no servidor);
o evento `atlas_corpo_trocar` continua levando **só o corpo de destino**, nunca os sistemas nem a estrutura.
Nível de detalhe, raio X, isolamento e posição da câmera recomeçam na troca (são do corpo que estava na tela).

## Consequências

### Positivas
- Comparar a mesma região nos dois corpos é um clique; a troca deixa de parecer que "apagou" a escolha.
- A regra é uma função pura, testada com os sistemas reais dos dois corpos.

### Negativas / riscos
- A tabela de correspondência é conhecimento de conteúdo dentro da página: sistema novo no pipeline pede revisão
  dela (o caso não previsto cai no "mesmo identificador", sem quebrar).
- A correspondência é por sistema, não por órgão: ligar "ossos" no masculino liga também "joelhos" no feminino,
  que traz ligamentos e meniscos.
- A troca espera o índice do outro corpo quando há estrutura aberta (dezenas a centenas de kB, uma vez por visita).
- Ao chegar com uma estrutura que acompanhou, a ficha conta como vista "por link" no outro corpo
  (`atlas_estrutura_ver`, só com o sistema e o corpo, como sempre).

### Obrigações decorrentes
- Testes: `correspondencia.test.ts` (regra), `Atlas.test.tsx` (troca com seleção, ida e volta, aviso), e2e do
  corpo feminino (volta ao masculino com sistemas, fêmur que acompanha).
- `docs/ATLAS.md` §4 (roteiro) e `CLAUDE.md` atualizados.

## Alternativas descartadas
- **Os dois corpos ao mesmo tempo, lado a lado na cena.** São pessoas diferentes (não se sobrepõem), dobra a carga
  no celular (o iPhone já trabalha no limite do orçamento) e pede busca e ficha por corpo. Fica como possível
  etapa futura, com plano próprio.
- **Correspondência gerada pelo pipeline, no manifesto.** Mais certo a longo prazo, mas muda os arquivos
  publicados e o manifesto por uma tabela de 12 linhas; reavaliar se os sistemas mudarem.
- **Guardar a seleção por corpo em `localStorage`.** Contra a regra de não guardar estado no navegador; a visita
  basta.
