# ADR-0030: No celular, a navegação é só o menu lateral (sem barra inferior)

- **Status:** Aceita
- **Data:** 2026-12-18
- **Decisores:** Sistemas TI (William) · Claude Code (Vitrine)
- **Relacionadas:** ADR-0017 (mockups da agência como referência visual; esta ADR muda uma parte dela, sem
  substituí-la), ADR-0013 (CSP sem inline), ADR-0026 (tamanho do texto). Diverge da especificação funcional v2,
  §3.1 (DIV-50), e retira o RF-SH-06 de `docs/REQUISITOS-minha-apm.md`.

## Contexto

Abaixo de 900 px a área tinha duas navegações ao mesmo tempo:

- uma **barra inferior fixa** com cinco abas (Início, Benefícios, Clube, Notícias, Carteirinha), no estilo de
  aplicativo, como pedem a spec v2 §3.1 e o mockup da agência;
- um **menu lateral** (drawer), aberto pelo botão do menu no cabeçalho, com todos os itens.

A barra repetia cinco dos itens do menu e deixava os outros só no menu, de modo que o associado precisava
conhecer os dois. A barra da spec ("Início, Benefícios, Carteirinha, Meu valor e Mais") nunca chegou a existir
como descrita: "Meu valor" depende de fonte que não existe (P-12) e "Mais" seria o próprio menu.

Decisão do William em 18/12/2026: a Minha APM é um site, e num site o menu lateral basta. Duas navegações não
fazem sentido; fica uma.

## Decisão

1. **A barra inferior deixa de existir.** Abaixo de 900 px a navegação é só o menu lateral (drawer), com os
   mesmos itens e a mesma ordem do trilho do computador.
2. **O botão do menu acompanha a rolagem.** O cabeçalho do mockup não é fixo (DIV-43); sem a barra, o botão
   seria o único caminho até o menu e sumiria ao rolar. Ele sai do cabeçalho, fica no canto onde o mockup o
   desenha e permanece a 12 px do topo da janela enquanto a página rola (`position: sticky`, sem JavaScript).
   Tem fundo próprio (`--menu-movel-fundo`), porque passa sobre o degradê escuro e sobre os cards claros.
3. **Abrir e fechar o menu não mexe na rolagem.** Quem só consultou o menu continua onde estava. Por isso a
   reserva de foco do topo é `scroll-margin-top` nos controles do conteúdo, e não `scroll-padding-top` no
   documento: com o segundo, focar o botão do menu ou um item do drawer (presos ao topo da janela) fazia a
   página rolar sozinha.
4. **O que a barra reservava na base encolhe:** o botão da Central fica a 16 px da base, o toast acima dele e o
   fim da página guarda 96 px. O foco continua sem ficar sob o botão da Central (WCAG 2.2, 2.4.11).

## Consequências

### Positivas
- Uma navegação só, igual no celular e no computador; item novo entra em um lugar.
- Mais área útil na tela do celular (a barra ocupava cerca de 76 px da base, mais a margem do botão da Central).
- Some o caso de "está na barra ou só no menu?" de cada rota (`rotuloInferior`, `ORDEM_INFERIOR`).

### Negativas / riscos
- **A carteirinha deixa de estar a um toque no celular.** A spec v2 §3.1 pede "carteirinha e busca a um toque de
  qualquer tela". A busca continua no cabeçalho; a carteirinha passa a dois toques (menu → Carteirinha digital),
  mais o atalho da Início. Se isso pesar no uso, a saída é um atalho no cabeçalho, não a volta da barra.
- **Diverge do mockup e da spec da agência** (DIV-50). A agência precisa ser avisada (P-101).
- O botão do menu fica sobre o conteúdo ao rolar e cobre um círculo de 44 px no canto superior esquerdo, como o
  botão da Central já faz na base.
- A troca de página fica a dois toques para qualquer destino (antes, um toque para os cinco da barra).

### Obrigações decorrentes
- Telas novas não assumem barra inferior: nada de reserva de 150 px na base nem de item "só na barra".
- e2e do shell: sem navegação "Atalhos"; o botão do menu no canto do cabeçalho, visível com a página rolada,
  abrindo e fechando o menu sem alterar a rolagem; o foco nunca sob o botão do menu nem sob o da Central.

## Alternativas descartadas

- **Manter só a barra inferior, com "Mais" abrindo o resto:** é o desenho da spec, mas mantém dois lugares para
  procurar e depende de "Meu valor", que não tem fonte.
- **Cabeçalho compacto fixo no topo, de ponta a ponta:** não cobre conteúdo, mas tira altura da tela o tempo todo
  e se afasta mais do mockup (cabeçalho em degradê que se dissolve sobre o conteúdo). Fica como opção se o botão
  flutuante incomodar.
- **Tirar a barra e deixar o botão do menu só no cabeçalho:** em página longa (o atlas, as solicitações) o
  associado teria de voltar ao topo para trocar de página.
