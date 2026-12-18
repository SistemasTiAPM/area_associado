# Registros de Decisão de Arquitetura (ADR) — area_associado

Decisões de arquitetura da Área do Associado da APM (`minha.apm.org.br`), tomadas durante o
planejamento da interface "Minha APM" (`docs/SPEC-minha-apm.md`). Cada ADR é imutável depois de
aceita: mudança de rumo gera uma ADR nova que **substitui** a anterior (status `Substituída por
ADR-xxxx`), nunca edição retroativa.

Pendências referenciadas (P-xx) estão no plano de implementação; as regras citadas são as do
`CLAUDE.md` do projeto.

## Índice

| Nº | Título | Status | Data |
|----|--------|--------|------|
| [ADR-0001](0001-spa-react-vite-servida-pelo-fastapi.md) | SPA React + Vite servida pelo FastAPI | Aceita | 2026-10-16 |
| [ADR-0002](0002-d365-via-mcp-hub-leitura-e-escrita.md) | Dynamics 365 somente via mcp_hub (leitura e escrita) | Aceita | 2026-10-16 |
| [ADR-0003](0003-solicitacoes-mysql-proprio-com-espelho-crm.md) | Solicitações em MySQL próprio com espelho no CRM | Aceita | 2026-10-16 |
| [ADR-0004](0004-grant-update-por-tabela-sem-delete.md) | GRANT UPDATE por tabela, nunca DELETE | Aceita | 2026-10-16 |
| [ADR-0005](0005-foto-de-perfil-entityimage-redimensionada.md) | Foto de perfil em `contact.entityimage`, redimensionada no servidor | Aceita | 2026-10-16 |
| [ADR-0006](0006-site-wordpress-leitura-direta-com-cache-local.md) | Site WordPress por leitura direta do MySQL, com cache local | Aceita | 2026-10-16 |
| [ADR-0007](0007-feature-flags-para-patrocinio-e-fatura.md) | Feature flags para funcionalidades sem fonte de dados | Aceita | 2026-10-16 |
| [ADR-0008](0008-totalpass-leitura-via-hub-e-deep-link.md) | TotalPass por leitura via hub e deep link, sem escrita | Aceita | 2026-10-16 |
| [ADR-0009](0009-parceiros-fora-de-escopo.md) | Integrações com parceiros fora de escopo nesta versão | Aceita | 2026-10-16 |
| [ADR-0010](0010-erp-somente-leitura-pos-parecer.md) | ERP (F&O) somente leitura, via hub, após parecer de licença | Aceita | 2026-10-16 |
| [ADR-0011](0011-cookie-de-sessao-cifrado.md) | Cookie de sessão cifrado | Aceita (2026-10-17) | 2026-10-16 |
| [ADR-0012](0012-analytics-evento-uso-transacao-propria.md) | Analytics em `evento_uso` com transação própria | Aceita | 2026-10-16 |
| [ADR-0013](0013-csp-sem-inline-no-spa.md) | CSP sem inline no SPA | Aceita | 2026-10-16 |
| [ADR-0014](0014-chave-de-integracao-contact-id-nunca-cpf.md) | Chave de integração é `contact_id`, nunca CPF | Aceita | 2026-10-16 |
| [ADR-0015](0015-troca-de-email-com-codigo-e-reautenticacao.md) | Troca de e-mail com código e reautenticação | Aceita | 2026-10-17 |
| [ADR-0016](0016-persona-incompleta-recusa-login.md) | Cadastro sem tipo ou situação recusa o login | Aceita | 2026-10-17 |
| [ADR-0017](0017-mockup-da-agencia-como-referencia-visual.md) | Mockups da agência como referência visual | Aceita | 2026-10-20 |
| [ADR-0018](0018-solicitacoes-v2-oito-status.md) | Solicitações v2: oito status da spec, marcador `sem_retorno`, atores (adenda à 0003) | Aceita | 2026-10-30 |
| [ADR-0019](0019-servico-de-jobs-in-process.md) | Serviço de jobs `area-associado-jobs` com agendador in-process, `GET_LOCK`, `job_execucao`, dry-run | Aceita | 2026-10-30 |
| [ADR-0020](0020-limites-de-negocio-por-contagem-no-banco.md) | Limites de negócio por contagem no banco; janela por minuto em memória; sem Redis | Aceita | 2026-10-30 |
| [ADR-0021](0021-feature-flags-v2.md) | Feature flags v2: chaves novas da spec v2 (adenda à 0007) | Aceita | 2026-10-30 |
| [ADR-0022](0022-usuario-de-banco-do-backoffice.md) | Usuário de banco próprio do backoffice (`apm_area_bo`) e só-leitura dos painéis | Aceita | 2026-10-30 |
| [ADR-0023](0023-espelho-de-solicitacoes-por-incident.md) | Espelho das solicitações por `incident`/`opportunity` e sincronização por mudança (adenda à 0018) | Aceita | 2026-11-04 |
| [ADR-0024](0024-solicitacoes-em-paridade-com-o-app.md) | Solicitações em paridade com o App APM: web lê o CRM, job escreve, conversa pela Timeline (adenda à 0023) | Aceita | 2026-11-13 |
| [ADR-0025](0025-direitos-do-titular-por-anonimizacao.md) | Direitos do titular pelo perfil: exportação síncrona e exclusão por anonimização feita pelo operador (DEC-06) | Aceita | 2026-11-19 |
| [ADR-0026](0026-consentimento-versionado-e-perfil-declarado.md) | Consentimento versionado append-only e perfil declarado no servidor: tratamento e tamanho de fonte (DEC-26, DEC-27) | Aceita | 2026-11-19 |
| [ADR-0027](0027-outbox-de-comunicacao-e-rd-station.md) | RD Station em simulação: conversões pela outbox, sincronia de estado por campos (DEC-18) e fila de ligações por e-mail | Aceita | 2026-11-27 |
| [ADR-0028](0028-atlas-de-anatomia.md) | Atlas de anatomia 3D próprio (fora da spec v2): dados abertos (BodyParts3D, tabela de termos do Z-Anatomy, Wikidata), ativos estáticos, CSP inalterada; prova de conceito | Aceita (prova de conceito) | 2026-12-16 |
| [ADR-0029](0029-atlas-v1.md) | Atlas de anatomia, v1: texto descritivo da Wikipédia, navegação entre estruturas, endereço da estrutura no fragmento, apontamento de erro e item de menu | Aceita (abertura a todos depende da P-91) | 2026-12-17 |
| [ADR-0030](0030-celular-sem-barra-inferior.md) | No celular, a navegação é só o menu lateral (sem barra inferior) | Aceita | 2026-12-18 |
| [ADR-0031](0031-atlas-corpo-feminino-parcial.md) | Atlas de anatomia: corpo feminino parcial, de fonte aberta (HuBMAP), como segundo corpo no mesmo atlas | Aceita (o item 7, sobre a troca de corpo, foi mudado pela ADR-0032) | 2026-12-18 |
| [ADR-0032](0032-atlas-troca-de-corpo-mantem-selecao.md) | Atlas de anatomia: trocar de corpo mantém o que estava selecionado (sistemas correspondentes e a estrutura que existe nos dois) | Aceita | 2026-12-18 |

## Mapa de dependências

```
0001 SPA ──────────────── 0013 CSP ──── 0006 WordPress
0002 Hub ──┬── 0003 Solicitações ── 0018 Solicitações v2 ── 0019 Jobs
           │                 └── 0004 UPDATE por tabela ── 0012 evento_uso ── 0022 Usuário do backoffice
           │                 └── 0020 Limites de negócio
           ├── 0005 Foto
           ├── 0008 TotalPass
           ├── 0010 ERP ──── 0007 Flags ──── 0021 Flags v2 ── 0009 Parceiros
           └── 0014 contact_id ── 0011 Cookie cifrado
```

## Status possíveis

- **Proposta** — em discussão; não orienta implementação até ser aceita.
- **Aceita** — vigente; o código deve refletir a decisão.
- **Substituída por ADR-xxxx** — mantida por histórico; a nova ADR é a vigente.
- **Rejeitada** — registrada para que a alternativa não seja reavaliada sem fato novo.

## Como criar uma ADR

1. Próximo número sequencial (`NNNN`), nome de arquivo em *kebab-case* sem acentos:
   `NNNN-titulo-curto.md`.
2. Preencher o template abaixo. Contexto cita **arquivos e linhas** do levantamento; Decisão
   usa frases afirmativas; Consequências listam obrigações verificáveis (pendências, regras do
   `CLAUDE.md`, testes).
3. Adicionar a linha no índice acima.
4. Uma ADR que altera regra do `CLAUDE.md` lista essa atualização em "Obrigações decorrentes";
   o `CLAUDE.md` é atualizado no mesmo conjunto de mudanças.
5. Integração com parceiro novo (ADR-0009) usa este mesmo template, definindo o
   `tipo_ativacao`, a autenticação, a trilha e os limites de chamada.

## Template

```markdown
# ADR-NNNN: <título>

- **Status:** Aceita
- **Data:** AAAA-MM-DD
- **Decisores:** Sistemas TI (William) · Claude Code (Sentinela/Atlas/Maestro/Vitrine/Estivador/Integrador)
- **Relacionadas:** ADR-xxxx, ...

## Contexto
<2–4 parágrafos: situação, restrições, fatos do levantamento com caminhos de arquivo>

## Decisão
<o que foi decidido, em frases afirmativas; detalhes técnicos concretos>

## Consequências
### Positivas
### Negativas / riscos
### Obrigações decorrentes
<o que precisa existir: pendências P-xx, regras do CLAUDE.md, testes>

## Alternativas descartadas
<cada alternativa com 1–2 frases de por que não>
```
