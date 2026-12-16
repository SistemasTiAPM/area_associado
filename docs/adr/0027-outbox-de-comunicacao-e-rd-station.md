# ADR-0027: RD Station em simulação — conversões pela outbox, sincronia de estado por campos e fila de ligações por e-mail

- **Status:** Aceita
- **Data:** 2026-11-27
- **Decisores:** Sistemas TI (William) · Claude Code (Integrador/Sentinela/Atlas/Maestro)
- **Relacionadas:** ADR-0003 (outbox e recuo), ADR-0004 (UPDATE por tabela), ADR-0007 e ADR-0021 (flags),
  ADR-0019 (jobs), ADR-0025 e ADR-0026 (P13). Aplica a DEC-18 do levantamento (a área emite, o RD orquestra).
  Contrato em `docs/CONTRATO-RD.md`.

## Contexto

A outbox `comunicacao_evento` produz o canal `rd` desde a Onda 2, e o job o suprimia (`sem_credencial`). A
rodada 1 da Onda 3 criou a autorização de ofertas e a frequência no perfil, mas nada as consumia. A
credencial real do RD é do Marketing (P-46) e o SMTP real ainda não existe (P-27). A spec §10.5 pede a fila
de ligações da Central; não há backoffice (Onda 6).

## Decisão

Plano aprovado pelo William em 27/11.

1. **Só o serviço de jobs fala com o RD.** Cliente em `app/integracoes/rdstation.py`, URL fixa, token só em
   memória, sem redirect, corpo de resposta nunca logado.
2. **Três modos:** `RD_MODE=desligado` (padrão), `real` (três credenciais no `.env.jobs`) e `stub` (só em
   development/test). O modo `desligado` existe para a virada da área não depender da P-46: o "stub proibido
   em produção" dos outros conectores vira aqui "stub proibido fora de development/test".
3. **Envio só com três condições:** modo ligado, flag `comunicacao_outbox` e `sql/018`. Faltando uma, o
   evento do canal `rd` continua `suprimido: sem_credencial` — gatilho velho não é guardado para disparar
   meses depois.
4. **Tudo vai como evento de conversão**, com os campos `cf_apm_*` no payload. Sem `PATCH` de contato (a
   documentação não aceita `cf_*` nele e limita a 24 por contato por dia) e sem `available_for_mailing`.
5. **Supressão por campos (DEC-18).** A retirada da autorização de ofertas não é um descadastro no RD: vira
   `cf_apm_suprimir_ofertas = true`, que a régua usa para segmentar. Chega em até um ciclo do job, não de
   forma síncrona — o processo web não fala com o RD. Isto ajusta a letra do RF-CM-03 ("descadastro
   síncrono") e do REQUISITOS §5.9 (`PATCH`), registrado neles.
6. **Sincronia de estado, não de eventos.** `rd_contato_sync` tem uma linha por associado com `versao`; a
   marcação acontece na transação da mudança (autorização, frequência, canal, pedido de cancelamento) e o
   job envia o estado do momento. Mudança durante o envio mantém a linha pendente. A sincronia nunca desiste
   (recuo no teto de 60 min); o evento de gatilho desiste em 10 tentativas, como as outras outboxes.
7. **Supressão local**, só no canal `rd` e só em oferta/engajamento — transacional sempre sai: cancelamento
   aberto; oferta de **parceiro** sem autorização (`sem_consentimento`; sem a `sql/017` também, por falha
   fechada); frequência "só o essencial" (`preferencia`, motivo novo). Aplicada na produção da outbox e
   reconferida pelo job antes de enviar. Retirar a autorização ou pedir "só o essencial" suprime, na mesma
   transação, o que estava pendente (RF-PE-12).
8. **Quais gatilhos são oferta de parceiro** (A03, A07, A11, A15) é classificação **provisória**; a base
   legal por gatilho é do jurídico (P-54).
9. **Fila de ligações** (TI-59): job diário às 8h manda um e-mail interno a `CENTRAL_EMAIL` com motivo, nome,
   número de associado, tipo e protocolo do CRM — **sem telefone**. A aplicação não tem UPDATE em
   `fila_ligacao`: o item sai da lista quando a solicitação é encerrada ou passa de 30 dias. Resultado da
   ligação e a ordem completa da régua ficam para o backoffice e para as fontes que faltam.
10. **Refresh token trocado pelo RD:** vale na memória do processo e gera aviso ao operador. Não é gravado
    no banco.

## Consequências

- Nada sai de verdade até a P-46 (RD) e a P-27 (SMTP). O que esta rodada entrega é o mecanismo, testado
  contra o simulado.
- Enquanto `CENTRAL_EMAIL` estiver vazio em produção, a fila de ligações não é entregue (hoje está vazio).
- Se o RD invalidar o refresh token antigo a cada renovação e o serviço reiniciar antes de o operador
  atualizar o `.env.jobs`, os envios param com `credencial` até a troca — o custo de não guardar segredo no
  banco. O ensaio da P-46 diz se isso acontece.
- A conversão `minha_apm_preferencias` cria um registro de conversão a cada mudança de preferência; o
  Marketing precisa saber que ela é técnica (não é "lead").
- Pessoa anonimizada (ADR-0025): a linha de `rd_contato_sync` fica sem dono e sem pendência; o contato no RD
  é tratado pelo encarregado no próprio RD.

## Alternativas rejeitadas

- **Descadastro por `available_for_mailing=false`:** desliga todo e-mail do RD para a pessoa; a autorização
  da área é só de ofertas de parceiros, e o REQUISITOS proíbe o campo.
- **`legal_bases` com status "declined":** não documentado; não se constrói sobre palpite.
- **Acumular os eventos do RD até a credencial chegar:** dispararia gatilho velho na régua.
- **Chamada síncrona do web ao RD na retirada:** viola a fronteira "integração só no job" e acopla a resposta
  ao associado à disponibilidade do RD.
- **Fila de ligações como view no portal do hub:** depende de entrega do hub; o e-mail interno usa o que a
  área já tem.
