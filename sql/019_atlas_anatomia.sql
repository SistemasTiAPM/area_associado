-- =====================================================================
-- area_associado — flag do atlas de anatomia 3D (ADR-0028; iniciativa fora
-- das ondas da spec v2, prova de conceito de 12/2026).
--
-- Rodar com o usuário ADMIN do RDS:
--   mysql --defaults-extra-file=~/.rds-admin.cnf --ssl-mode=REQUIRED \
--         area_associado < sql/019_atlas_anatomia.sql
-- Registrar o hash no schema_migrations após aplicar (docs/PROVISIONAMENTO.md §2.10).
--
-- O QUÊ
--   Uma linha na tabela existente `feature_flag` (sql/003): `atlas_anatomia`,
--   desligada. Com ela desligada a rota `/area/atlas` da SPA não existe
--   ("Página não encontrada") e não aparece em menu nenhum.
--
-- O QUE NÃO TEM
--   Nenhuma tabela, nenhuma coluna, NENHUM GRANT. O atlas não guarda nada por
--   associado: os ativos (malhas e nomes) são arquivos estáticos gerados fora
--   da aplicação (`ferramentas/atlas/`). A única escrita é a ação
--   `atlas_medicao` em `evento_uso`, que já existe (sql/004).
--
-- Reexecução segura: só a `descricao` é atualizada — `ligada` NUNCA é tocada
-- por esta migração, para não religar nem desligar o que o operador decidiu.
-- Nasce desligada (CLAUDE.md, regra 19). Ligar para todos os associados
-- depende do parecer jurídico sobre o conteúdo CC BY-SA (docs/PENDENCIAS.md).
-- =====================================================================

USE `area_associado`;

INSERT INTO `feature_flag` (`chave`, `ligada`, `descricao`) VALUES
    ('atlas_anatomia', 0, 'Atlas de anatomia 3D (ADR-0028) — prova de conceito; ligar só na janela de medição, abrir a todos depende do parecer jurídico')
AS novo
ON DUPLICATE KEY UPDATE `descricao` = novo.`descricao`;
