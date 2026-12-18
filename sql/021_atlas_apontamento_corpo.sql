-- =====================================================================
-- area_associado — atlas de anatomia: apontamento de erro com o CORPO
-- (ADR-0031, corpo feminino parcial; iniciativa fora das ondas da spec v2).
--
-- O QUÊ
--   O atlas passa a ter dois corpos: o masculino (corpo inteiro, BodyParts3D)
--   e o feminino (parcial, HuBMAP). A lista de erros apontados precisa dizer
--   em qual deles a pessoa estava, e o corpo feminino usa identificadores de
--   duas ontologias. Em `atlas_apontamento` (sql/020):
--
--   `corpo`         coluna nova: 'm' (masculino) ou 'f' (feminino). NOT NULL
--                   com DEFAULT 'm': as linhas que já existem são do masculino
--                   (era o único corpo) e a aplicação ANTERIOR a este commit,
--                   que não conhece a coluna, continua gravando sem erro.
--   `estrutura_id`  passa de VARCHAR(10) a VARCHAR(16) e o CHECK passa a
--                   aceitar `FMA` + até 7 dígitos OU `UBERON` + 7 dígitos (o
--                   identificador dos ativos do corpo feminino pode ser de
--                   qualquer das duas). O LOCATE continua fechando a fresta do
--                   `$` do REGEXP_LIKE, que aceita quebra de linha no fim.
--   coerência       UBERON só no corpo 'f': o masculino (BodyParts3D) só tem
--                   identificadores da FMA.
--
-- O QUE NÃO MUDA
--   Sem CPF (ADR-0014). Mesmos índices: a contagem do limite (ADR-0020) segue
--   por (`contact_id`, `criado_em`) e passa a considerar também o corpo: um
--   apontamento por (associado, corpo, estrutura, tipo) em 24 h.
--
-- PRIVILÉGIO (ADR-0004, CLAUDE.md regras 8 e 14)
--   Continua SÓ INSERT para a aplicação: NENHUMA concessão nesta migração.
--   Sem UPDATE (fora de `TABELAS_COM_UPDATE` em scripts/db_check.py), sem
--   DELETE.
--
-- ORDEM: aplicar ANTES do deploy do código que grava `corpo`. Sem ela, com o
--   código novo, `POST /api/v1/atlas/apontamentos` responde 503
--   `recurso_indisponivel` (a coluna não existe) e o resto do atlas funciona.
--
-- COMO APLICAR (usuário ADMIN do RDS; a aplicação não tem DDL)
--   1. mysql --defaults-extra-file=~/.rds-admin.cnf --ssl-mode=REQUIRED \
--        area_associado < sql/021_atlas_apontamento_corpo.sql
--   2. registrar o sha256 em schema_migrations (docs/PROVISIONAMENTO.md §2.12);
--   3. docker compose exec area-associado python -m scripts.db_check
--
-- NÃO REAPLICÁVEL: é um único ALTER; a segunda execução falha inteira, sem
-- alterar nada (erro 3821, "Check constraint 'ck_atlas_apontamento_estrutura'
-- is not found"). Registrar em `schema_migrations` (versao '021').
-- =====================================================================

USE `area_associado`;

ALTER TABLE `atlas_apontamento`
    MODIFY COLUMN `estrutura_id` VARCHAR(16) NOT NULL
        COMMENT 'identificador da estrutura nos ativos do atlas: FMA ou UBERON',
    ADD COLUMN `corpo` CHAR(1) NOT NULL DEFAULT 'm'
        COMMENT 'corpo do atlas em que o erro foi apontado: m (masculino) | f (feminino)'
        AFTER `estrutura_id`,
    DROP CHECK `ck_atlas_apontamento_estrutura`,
    ADD CONSTRAINT `ck_atlas_apontamento_estrutura_id` CHECK (
        REGEXP_LIKE(`estrutura_id`, '^(FMA[0-9]{1,7}|UBERON[0-9]{7})$', 'c') AND LOCATE('\n', `estrutura_id`) = 0
    ),
    -- Comparação binária e sem preenchimento: 'M' e 'm ' não passam (a coluna é _ci).
    ADD CONSTRAINT `ck_atlas_apontamento_corpo` CHECK (`corpo` COLLATE utf8mb4_0900_bin IN ('m', 'f')),
    -- UBERON só existe nos ativos do corpo feminino: no masculino o identificador é sempre FMA.
    ADD CONSTRAINT `ck_atlas_apontamento_corpo_estrutura` CHECK (
        `corpo` COLLATE utf8mb4_0900_bin = 'f' OR LEFT(`estrutura_id`, 3) COLLATE utf8mb4_0900_bin = 'FMA'
    );

-- Conferência:
--   SHOW CREATE TABLE atlas_apontamento\G   -- `corpo` char(1) NOT NULL DEFAULT 'm'; `estrutura_id` varchar(16)
--   SHOW GRANTS FOR 'apm_area'@'%';         -- nenhuma linha citando atlas_apontamento
--   docker compose exec area-associado python -m scripts.db_check
