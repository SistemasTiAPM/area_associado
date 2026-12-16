# Contrato RD Station Marketing ↔ Minha APM

Estado: **em simulação desde 2026-11-27** (Onda 3, rodada 2; ADR-0027). A área consome este contrato em
`app/integracoes/rdstation.py` e roda contra o simulado (`app/integracoes/rdstation_stub.py`, `RD_MODE=stub`,
só em development/test). Em produção o modo é `desligado` até a P-46 (app OAuth2, campos e fluxos — dono:
Marketing).

Conferido na documentação oficial em 27/11/2026 e contra o que o `totalpass` já faz em produção na mesma
conta. O que a documentação **não** diz está marcado "a validar no ensaio" e é parte da P-46.

## Transporte

- **Só o serviço de jobs fala com o RD.** O processo web nunca (regra 16). URL fixa
  `https://api.rd.services` — constante do cliente, não configuração (não há sandbox).
- `POST /auth/token`, corpo JSON `{client_id, client_secret, refresh_token}` → `{access_token, expires_in,
  refresh_token}`. O access token vale 24 h (`expires_in` 86400) e vive só na memória do processo, com margem
  de 5 min. Recusa: 401 `INVALID_REFRESH_TOKEN`.
- **Refresh token:** a documentação diz que "não expira" e que a renovação devolve "o novo refresh_token";
  não diz se o anterior deixa de valer. A área usa o do `.env.jobs`; se o RD devolver um **diferente**, ele
  passa a valer na memória do processo e sai um aviso (`evento_log` `rd_refresh_token_mudou`) para o operador
  atualizar o `.env.jobs`. Segredo não vai para o banco (regra 4). *A validar no ensaio.*
- Chamadas com `Authorization: Bearer <access_token>`; no 401 a área renova **uma** vez e repete.
- Timeout `RD_TIMEOUT` (15 s; conexão 5 s), **sem seguir redirect**, resposta com teto de 256 KiB. O corpo de
  resposta do RD nunca vai para log: só o `error_type` reduzido a um identificador (`invalid_option`).

## Credenciais e modo

| Item | Valor |
|---|---|
| `RD_MODE` | `desligado` (padrão) · `real` · `stub` (só development/test — o `Settings` recusa fora deles) |
| `RD_CLIENT_ID`, `RD_CLIENT_SECRET`, `RD_REFRESH_TOKEN` | só no `.env.jobs` (0600, fora do git); obrigatórias com `RD_MODE=real` |
| `RD_TAGS` | tags aplicadas ao contato em cada conversão (padrão `minha-apm`) |
| Flag | `comunicacao_outbox` — desligada = nada sai, mesmo com `RD_MODE=real` |
| Banco | `sql/018` aplicada (fila de sincronia e motivo `preferencia`) |

O envio só acontece com os três: modo ligado, flag ligada e `sql/018`. Faltando um, o evento do canal `rd`
é `suprimido: sem_credencial` e a fila de sincronia só acumula a marca.

## O que a área envia

Um único tipo de chamada de escrita: **evento de conversão**.

`POST /platform/events?event_type=conversion`

```json
{
  "event_type": "CONVERSION",
  "event_family": "CDP",
  "payload": {
    "conversion_identifier": "minha_apm_a04",
    "email": "<e-mail do cadastro, lido do cache na hora>",
    "cf_apm_contactid": "<GUID do contact no CRM>",
    "cf_apm_categoria": "Efetivo",
    "cf_apm_canal_preferido": "email",
    "cf_apm_cancelamento_pedido": false,
    "cf_apm_suprimir_ofertas": true,
    "tags": ["minha-apm"]
  }
}
```

Resposta 200: `{"event_uuid": "..."}` (guardado em `comunicacao_evento.externo_id` / `rd_contato_sync.externo_id`).

| Campo | Origem | Observação |
|---|---|---|
| `conversion_identifier` | gatilho (`minha_apm_a01`…`minha_apm_a20`) ou `minha_apm_preferencias` (sincronia de estado) | **provisório**: a tabela gatilho → identificador → fluxo é do Marketing (P-46) |
| `email` | `associado_perfil.email` | chave do contato na API do RD; nunca gravado na outbox |
| `cf_apm_contactid` | `contact_id` | **chave da APM; sempre**. Sem este campo na conta, nada é enviado |
| `cf_apm_categoria` | `associado_perfil.tipo_associado` | |
| `cf_apm_canal_preferido` | `perfil_declarado.canal_preferido` | hoje só `email` |
| `cf_apm_cancelamento_pedido` | pedido de cancelamento aberto | |
| `cf_apm_suprimir_ofertas` | cancelamento pedido **ou** sem autorização de ofertas **ou** frequência "só o essencial" | é por este campo que a régua do RD tira a pessoa das ofertas (DEC-18) |

**Nunca sai:** CPF, nome, telefone, endereço, texto escrito pelo associado, `available_for_mailing`,
`legal_bases`, qualquer campo fora da lista acima (`CAMPOS_PERMITIDOS`; o cliente recusa com
`conteudo_recusado` e valor com cara de CPF é recusado em qualquer campo).

Campo que não existe na conta é **omitido** do envio (o RD recusaria o evento inteiro); booleano em campo de
texto vai como `sim`/`nao`. Os tipos são lidos da conta (abaixo), uma vez por hora.

### Por que não `PATCH` de contato nem descadastro pela API

- `PATCH /platform/contacts/email:{email}`: a documentação não lista `cf_*` no corpo e o limite é de 24
  chamadas por contato por dia. Os campos vão no payload da conversão, como no `totalpass`.
- Descadastro: a única forma documentada é `available_for_mailing` no payload, que o REQUISITOS §5.9 proíbe
  (desligaria **todo** e-mail do RD para a pessoa, não só ofertas). `legal_bases` só tem o exemplo
  `communications/consent/granted`, sem lista de valores. A retirada da autorização chega ao RD como
  `cf_apm_suprimir_ofertas = true`, em até um ciclo do job (≈ 1 min). O descadastro geral continua sendo o
  link do próprio e-mail do RD.

## O que a área lê

`GET /platform/contacts/fields` → `{"fields": [{"api_identifier", "data_type", "custom_field", ...}]}`. A
área usa só `api_identifier` começando por `cf_` e o `data_type` (`BOOLEAN`, `STRING`, `STRING[]`, `INTEGER`).
É a leitura inócua do `scripts/check_rd.py`. (`GET /marketing/account_info`, citado no REQUISITOS, saiu da
documentação; não é usado.)

Retorno de entrega/abertura/clique: **não** por API nem webhook nesta fase. Vem por UTM + código do gatilho
no clique (RF-CM-05, Onda 4). Webhook do RD seria rota pública nova: só com ADR própria.

## Limites do RD (documentação de 27/11/2026)

| Limite | Valor | Como a área respeita |
|---|---|---|
| Conta (GET/POST/PATCH/DELETE) | 120/min (Light, Basic, Pro) · 500/min (Advanced) | lote de 50 por job, a cada 60 s (`JOBS_LOTE`, `JOBS_INTERVALO_RD`) |
| Eventos por contato | 120 em 24 h | um evento por gatilho + um por mudança de estado |
| Estouro | HTTP 429 `{"error", "max", "usage", "remaining_time"}` (ms) | o processo pausa pelo `remaining_time` e a rodada para sem gastar tentativa |

## Erros → comportamento

| Resposta | Código nosso | Classe | O que acontece |
|---|---|---|---|
| 2xx | — | — | `enviado` + `comunicacao_envio` (`rd_api`) |
| 400, 414, 422 | `entrada_invalida` | definitiva | `falhou` + `evento_log`; não repete |
| 404 | `nao_encontrado` | definitiva | idem |
| 401 (depois de renovar), 403, token recusado | `credencial` | sistêmica | a rodada para; nenhuma linha gasta tentativa |
| 429 | `limite_taxa` | sistêmica | idem, com pausa |
| conta sem `cf_apm_contactid` | `campo_chave_ausente` | sistêmica | idem |
| 3xx | `fonte_indisponivel` | transitória | redirect nunca é seguido |
| 5xx, timeout, rede, corpo > 256 KiB | `fonte_indisponivel` | transitória | recuo 1, 2, 4 … 60 min; evento: 10 tentativas → `falhou`; sincronia de estado: nunca desiste |

Enviada sem resposta (timeout depois do envio) = resultado incerto: a repetição só duplica a conversão no
histórico do contato.

## Comportamento da área

- **Eventos** (`enviar_rd`): consome o canal `rd` de `comunicacao_evento`. Antes de enviar confere se o fato
  ainda vale (solicitação cancelada → `fato_mudou`) e se a supressão mudou desde a produção (cancelamento,
  autorização retirada, frequência mínima). Transacional (A04, A05, A06, A16, A19) nunca é suprimido.
- **Estado** (`sincronizar_rd`): consome `rd_contato_sync`. Quem muda a autorização de ofertas, a frequência,
  o canal preferido ou abre/fecha um pedido de cancelamento é marcado na mesma transação; o job envia o
  estado do momento (`minha_apm_preferencias`). Se a pessoa mudar de novo durante o envio, a linha continua
  pendente.
- **RD inativo:** evento do canal `rd` → `suprimido: sem_credencial` (gatilho velho não é disparado depois);
  marca de sincronia fica até o RD ligar (sai o estado do dia).
- **Simulação:** com `JOBS_APLICAR=0` nenhum dos dois envia; só relata no log.

## Verificação

```bash
docker compose --profile jobs exec area-associado-jobs python -m scripts.check_rd
```

`RD_MODE=desligado` → informa e sai 0. `real` → renova o token, lê os campos e lista os `cf_apm_*`
(`ok`, `aviso` para opcional ausente, `FALTA` para o campo-chave). Não imprime segredo, e-mail nem dado de
contato. Não envia conversão.

## O que falta do lado do RD (P-46)

1. App OAuth2 privado para a área (ou reuso do app do `totalpass`) e geração do refresh token.
2. Campos `cf_apm_*` da tabela acima criados na conta, com o tipo decidido (texto ou booleano).
3. Tabela gatilho A01–A20 → `conversion_identifier` → fluxo, e a segmentação por `cf_apm_suprimir_ofertas`.
4. Ensaio com um contato de teste: conversão recebida, campos atualizados, comportamento do refresh token.
5. Base legal do envio de conversões e campos ao RD (jurídico, P-54).
