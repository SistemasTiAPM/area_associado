-- =====================================================================
-- area_associado — atlas de anatomia v1: apontamento de erro pelo associado
-- (ADR-0029; iniciativa fora das ondas da spec v2).
--
-- O QUÊ
--   `atlas_apontamento`: cada vez que o associado aponta um erro numa
--   estrutura do atlas (nome errado, texto errado, peça do modelo errada ou
--   outro), nasce UMA linha. É a "lista própria do atlas": quem lê é a área
--   científica, por `scripts/atlas_apontamentos.sql` (operador) até existir a
--   tela de triagem no backoffice (Onda 6).
--
--   `estrutura_id`     identificador FMA da estrutura (`FMA` + até 7 dígitos),
--                      o mesmo dos ativos estáticos do atlas.
--   `tipo`             nome | texto | modelo | outro.
--   `comentario`       texto livre OPCIONAL do associado (até 500). É dado do
--                      titular: entra na exportação, é apagado na anonimização
--                      (`scripts/anonimizar_titular.sql`) e tem prazo próprio
--                      em docs/RETENCAO.md.
--   `versao_conteudo`  versão do conteúdo que a pessoa via ao apontar (16 hex
--                      do manifesto do atlas): diz se o erro já foi corrigido
--                      numa versão posterior.
--
-- O QUE NÃO TEM
--   CPF nunca (ADR-0014): a chave é `contact_id`; `sub_hash` é o HMAC do sub
--   (LOG_HASH_KEY), para correlação com `evento_log`. O CHECK recusa CPF no
--   comentário. Não há estado de triagem aqui: a triagem nasce com o
--   backoffice, em migração própria.
--
-- PRIVILÉGIO (ADR-0004, CLAUDE.md regras 8 e 14)
--   SÓ INSERT para a aplicação: NENHUMA concessão nesta migração — vale o
--   SELECT, INSERT do schema (sql/000). Sem UPDATE (fora de
--   `TABELAS_COM_UPDATE` em scripts/db_check.py), sem DELETE. Apontamento não
--   se edita nem se desfaz: corrigir é apontar de novo.
--
-- LIMITE (ADR-0020): no máximo 10 apontamentos por associado em 24 h e 1 por
--   (associado, estrutura, tipo) em 24 h, contados NESTA tabela, na transação
--   da gravação — por isso o índice por (`contact_id`, `criado_em`).
--
-- COMO APLICAR (usuário ADMIN do RDS; a aplicação não tem DDL)
--   1. mysql --defaults-extra-file=~/.rds-admin.cnf --ssl-mode=REQUIRED \
--        area_associado < sql/020_atlas_apontamento.sql
--   2. registrar o sha256 em schema_migrations (docs/PROVISIONAMENTO.md §2.11);
--   3. docker compose exec area-associado python -m scripts.db_check
--   Enquanto não for aplicada, `POST /api/v1/atlas/apontamentos` responde 503
--   `recurso_indisponivel` (com a flag `atlas_anatomia` ligada) e o resto do
--   atlas funciona: os ativos são arquivos estáticos.
--
-- REAPLICÁVEL sem erro e sem efeito: `CREATE TABLE IF NOT EXISTS`, nenhum
-- GRANT, nenhuma semente, nenhum ALTER. Registrar em `schema_migrations`
-- (versao '020').
-- =====================================================================

USE `area_associado`;

CREATE TABLE IF NOT EXISTS `atlas_apontamento` (
    `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `criado_em`       DATETIME(6)     NOT NULL DEFAULT (UTC_TIMESTAMP(6)) COMMENT 'UTC',
    `contact_id`      CHAR(36)        NOT NULL COMMENT 'GUID do contact no CRM (ADR-0014), CPF nunca',
    `sub_hash`        CHAR(64)        NOT NULL COMMENT 'HMAC do sub (LOG_HASH_KEY), correlação com evento_log',
    `estrutura_id`    VARCHAR(10)     NOT NULL COMMENT 'identificador FMA da estrutura (ativos do atlas)',
    `tipo`            VARCHAR(8)      NOT NULL COMMENT 'nome | texto | modelo | outro',
    `comentario`      VARCHAR(500)    NULL     COMMENT 'texto livre opcional do associado, apagado na anonimização',
    `versao_conteudo` CHAR(16)        NOT NULL COMMENT 'versão do conteúdo vista ao apontar (16 hex do manifesto)',
    `request_id`      CHAR(16)        NULL,
    PRIMARY KEY (`id`),
    KEY `ix_atlas_apontamento_contato` (`contact_id`, `criado_em`),
    KEY `ix_atlas_apontamento_estrutura` (`estrutura_id`, `criado_em`),
    CONSTRAINT `ck_atlas_apontamento_contact_id` CHECK (
        REGEXP_LIKE(`contact_id`, '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 'c')
    ),
    CONSTRAINT `ck_atlas_apontamento_sub_hash` CHECK (REGEXP_LIKE(`sub_hash`, '^[0-9a-f]{64}$', 'c')),
    -- `$` do REGEXP_LIKE aceita uma quebra de linha no fim: o LOCATE fecha essa fresta.
    CONSTRAINT `ck_atlas_apontamento_estrutura` CHECK (
        REGEXP_LIKE(`estrutura_id`, '^FMA[0-9]{1,7}$', 'c') AND LOCATE('\n', `estrutura_id`) = 0
    ),
    -- Comparação binária e sem preenchimento: 'NOME' e 'nome ' não passam (a coluna é _ci).
    CONSTRAINT `ck_atlas_apontamento_tipo` CHECK (
        `tipo` COLLATE utf8mb4_0900_bin IN ('nome', 'texto', 'modelo', 'outro')
    ),
    CONSTRAINT `ck_atlas_apontamento_versao` CHECK (REGEXP_LIKE(`versao_conteudo`, '^[0-9a-f]{16}$', 'c')),
    CONSTRAINT `ck_atlas_apontamento_request_id` CHECK (
        `request_id` IS NULL OR REGEXP_LIKE(`request_id`, '^[0-9a-f]{16}$', 'c')
    ),
    -- Comentário: vazio é NULL (nunca ''), sem caractere de controle além da
    -- quebra de linha e sem CPF (mesmo padrão de sql/004 e sql/017).
    CONSTRAINT `ck_atlas_apontamento_comentario` CHECK (
        `comentario` IS NULL OR (
            CHAR_LENGTH(TRIM(`comentario`)) >= 1
            AND NOT REGEXP_LIKE(`comentario`, '[\\x00-\\x09\\x0B-\\x1F\\x7F]')
            AND NOT REGEXP_LIKE(`comentario`,
                '(^|[^0-9a-fA-F])[0-9]{3}[.]?[0-9]{3}[.]?[0-9]{3}-?[0-9]{2}([^0-9a-fA-F]|$)')
        )
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência:
--   SHOW CREATE TABLE atlas_apontamento\G
--   SHOW GRANTS FOR 'apm_area'@'%';      -- nenhuma linha citando atlas_apontamento
--   docker compose exec area-associado python -m scripts.db_check
