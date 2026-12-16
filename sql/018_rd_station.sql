-- =====================================================================
-- area_associado — RD Station em simulação e supressão por preferência
-- (Onda 3, rodada 2; TI-53; ADR-0027; docs/CONTRATO-RD.md).
--
-- O QUÊ
--   1. `rd_contato_sync`: fila de SINCRONIA DE ESTADO com o RD Station — no
--      máximo uma linha por associado, dizendo "os campos `cf_apm_*` deste
--      contato precisam ser reenviados". Não é log de eventos: o job lê o
--      estado ATUAL (autorização, frequência, canal, cancelamento pedido) na
--      hora de enviar. `versao` sobe a cada marcação: se o associado mudar de
--      ideia enquanto o job envia, a linha continua pendente e o estado novo
--      sai no ciclo seguinte (nunca se perde a última decisão).
--      Nenhum e-mail, telefone ou CPF: o endereço é lido do cache do perfil
--      na hora do envio.
--   2. Motivo de supressão `preferencia` (frequência "só o essencial" do
--      perfil declarado, sql/017) em `comunicacao_evento.supressao_motivo` e
--      em `comunicacao_supressao.motivo`.
--
-- PRIVILÉGIO (ADR-0004, CLAUDE.md regra 14)
--   `rd_contato_sync`: GRANT UPDATE só em
--     pendente_desde, motivo, versao, tentativas, proxima_em, erro_codigo,
--     sincronizado_em, externo_id, atualizado_em — a marcação é um
--     INSERT ... ON DUPLICATE KEY UPDATE (web e jobs) e o job fecha a linha.
--     Imutáveis: contact_id, criado_em. Sem DELETE.
--   As outras duas tabelas não ganham privilégio novo.
--
-- COMO APLICAR (usuário ADMIN do RDS; a aplicação não tem DDL)
--   mysql --defaults-extra-file=~/.rds-admin.cnf --ssl-mode=REQUIRED \
--     area_associado < sql/018_rd_station.sql
--   registrar o sha256 em schema_migrations (docs/PROVISIONAMENTO.md §2.9) e
--   rodar o db_check.
--   Acrescentar valor ao FIM de um ENUM é mudança só de metadados (INSTANT no
--   MySQL 8.4): sem cópia de tabela, sem janela.
--   Enquanto não for aplicada: nada é marcado para sincronia, a supressão por
--   frequência não é aplicada e o envio ao RD fica inativo (o evento do canal
--   `rd` continua nascendo/ficando `suprimido: sem_credencial`, como hoje).
--
-- REAPLICÁVEL: sim — os MODIFY repetem a mesma definição, a tabela usa IF NOT
-- EXISTS e o GRANT é idempotente. Registrar em `schema_migrations` ('018').
-- =====================================================================

USE `area_associado`;

ALTER TABLE `comunicacao_evento`
    MODIFY COLUMN `supressao_motivo` ENUM('limite_semana','financeiro','cancelamento','sem_consentimento',
                                          'recomendado_recente','sem_credencial','fato_mudou',
                                          'preferencia') NULL;

ALTER TABLE `comunicacao_supressao`
    MODIFY COLUMN `motivo` ENUM('limite_semana','financeiro','cancelamento','sem_consentimento',
                                'recomendado_recente','sem_credencial','fato_mudou',
                                'preferencia') NOT NULL;

CREATE TABLE IF NOT EXISTS `rd_contato_sync` (
    `contact_id`      CHAR(36)         NOT NULL COMMENT 'GUID do contact no CRM (ADR-0014); CPF e e-mail nunca',
    `pendente_desde`  DATETIME(6)      NULL COMMENT 'UTC — NULL = em dia com o RD; preenchido = campos a reenviar',
    `motivo`          ENUM('consentimento','preferencia','cancelamento','cadastro') NOT NULL
                                       COMMENT 'última causa da marcação (só rastro; o job envia o estado inteiro)',
    `versao`          INT UNSIGNED     NOT NULL DEFAULT 1 COMMENT 'sobe a cada marcação; o job só fecha a versão que leu',
    `tentativas`      TINYINT UNSIGNED NOT NULL DEFAULT 0,
    `proxima_em`      DATETIME(6)      NULL COMMENT 'UTC — não tentar antes (recuo)',
    `erro_codigo`     VARCHAR(48)      NULL COMMENT 'código curto nosso; nunca corpo de resposta do RD',
    `sincronizado_em` DATETIME(6)      NULL COMMENT 'UTC — último envio confirmado pelo RD',
    `externo_id`      VARCHAR(64)      NULL COMMENT 'event_uuid devolvido pelo RD, sem PII',
    `criado_em`       DATETIME(6)      NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    `atualizado_em`   DATETIME(6)      NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (`contact_id`),
    KEY `ix_rd_sync_fila` (`pendente_desde`, `proxima_em`),
    CONSTRAINT `ck_rd_sync_contact_id` CHECK (
        REGEXP_LIKE(`contact_id`, '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 'c')
    ),
    CONSTRAINT `ck_rd_sync_tentativas` CHECK (`tentativas` <= 20),
    CONSTRAINT `ck_rd_sync_erro` CHECK (
        `erro_codigo` IS NULL OR REGEXP_LIKE(`erro_codigo`, '^[a-z][a-z0-9_]{0,47}$', 'c')
    ),
    CONSTRAINT `ck_rd_sync_externo_id` CHECK (
        `externo_id` IS NULL OR REGEXP_LIKE(`externo_id`, '^[A-Za-z0-9_.:-]{1,64}$', 'c')
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

GRANT UPDATE (`pendente_desde`, `motivo`, `versao`, `tentativas`, `proxima_em`, `erro_codigo`,
              `sincronizado_em`, `externo_id`, `atualizado_em`)
    ON `area_associado`.`rd_contato_sync` TO 'apm_area'@'%';
FLUSH PRIVILEGES;

-- Conferência:
--   SHOW GRANTS FOR 'apm_area'@'%';      -- UPDATE por coluna em rd_contato_sync
--   SHOW COLUMNS FROM comunicacao_evento LIKE 'supressao_motivo';   -- ... 'preferencia'
--   docker compose exec area-associado python -m scripts.db_check
