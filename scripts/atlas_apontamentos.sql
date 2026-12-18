-- =====================================================================
-- area_associado — lista de erros apontados no atlas de anatomia, para a
-- área científica (ADR-0029, ADR-0031; tabela `atlas_apontamento`, sql/020 e sql/021).
--
-- QUEM RODA: o operador, com a credencial ADMINISTRATIVA (ou de leitura) do
-- RDS, e entrega o resultado à área científica. Enquanto não existir a tela
-- de triagem no backoffice (Onda 6), esta consulta É a lista.
--
-- SÓ LEITURA: nenhum comando aqui altera linha (só SET de variável e SELECT).
--
-- COMO RODAR (de /home/ubuntu/area_associado)
--   Tudo, em tabela:
--     mysql --defaults-extra-file=~/.rds-admin.cnf --ssl-mode=REQUIRED --table area_associado \
--       < scripts/atlas_apontamentos.sql
--   Só de uma data em diante, de uma estrutura e/ou de um corpo (as três variáveis são opcionais;
--   `@corpo` é 'm', masculino, ou 'f', feminino):
--     mysql --defaults-extra-file=~/.rds-admin.cnf --ssl-mode=REQUIRED --table area_associado \
--       -e "SET @desde='2027-01-01'; SET @estrutura='FMA24474'; SET @corpo='f'; SOURCE scripts/atlas_apontamentos.sql;"
--   Para planilha, troque `--table` por `--batch` (colunas separadas por TAB; a quebra de
--   linha do comentário sai como `\n`).
--
-- O QUE SAI
--   1. Resumo por corpo, estrutura e tipo: quantos apontamentos, de quantos
--      autores, primeiro e último, e em quais versões do conteúdo.
--   2. Lista, agrupável por corpo e estrutura: `criado_em` (UTC), `corpo`
--      (`m` masculino, `f` feminino), `estrutura_id`, `tipo`, `comentario`,
--      `versao_conteudo` e `autor`.
--   Saída vazia = nenhum apontamento no recorte pedido.
--
-- O QUE NÃO SAI
--   `contact_id`, nome, e-mail, CPF (a área nem tem). `autor` são só os 8
--   primeiros caracteres do HMAC do sub — serve para ver que dois apontamentos
--   são da mesma pessoa, não para saber quem é. `anonimizado` = titular que
--   pediu exclusão (o comentário dele já é NULL).
--   O NOME da estrutura não está no banco: está no conteúdo do atlas DAQUELE
--   CORPO, pelo mesmo identificador (FMA nos dois corpos, UBERON só no
--   feminino; docs/ATLAS.md). O mesmo identificador pode existir nos dois
--   corpos, com nome, texto e peça próprios: leia sempre junto com `corpo`.
--   `versao_conteudo` diz qual versão a pessoa via: apontamento de versão
--   antiga pode já estar corrigido.
--
-- Depende da sql/020 e da sql/021: sem a tabela, o primeiro SELECT falha com
-- "Table 'area_associado.atlas_apontamento' doesn't exist"; sem a sql/021, com
-- "Unknown column 'a.corpo' in 'field list'".
-- =====================================================================

SET @desde := COALESCE(@desde, '2000-01-01');
SET @estrutura := NULLIF(TRIM(COALESCE(@estrutura, '')), '');
SET @corpo := NULLIF(TRIM(COALESCE(@corpo, '')), '');

-- 1. Resumo por corpo, estrutura e tipo.
SELECT a.`corpo`,
       a.`estrutura_id`,
       a.`tipo`,
       COUNT(*)                                   AS apontamentos,
       COUNT(DISTINCT a.`sub_hash`)               AS autores,
       SUM(a.`comentario` IS NOT NULL)            AS com_comentario,
       MIN(a.`criado_em`)                         AS primeiro_em,
       MAX(a.`criado_em`)                         AS ultimo_em,
       GROUP_CONCAT(DISTINCT a.`versao_conteudo` ORDER BY a.`versao_conteudo` SEPARATOR ' ') AS versoes
  FROM `atlas_apontamento` a
 WHERE a.`criado_em` >= @desde
   AND (@estrutura IS NULL
        OR a.`estrutura_id` = CONVERT(@estrutura USING utf8mb4) COLLATE utf8mb4_unicode_ci)
   AND (@corpo IS NULL
        OR a.`corpo` = CONVERT(@corpo USING utf8mb4) COLLATE utf8mb4_unicode_ci)
 GROUP BY a.`corpo`, a.`estrutura_id`, a.`tipo`
 ORDER BY apontamentos DESC, a.`corpo`, a.`estrutura_id`, a.`tipo`;

-- 2. Lista, agrupável por corpo e estrutura (mais recentes primeiro dentro de cada uma).
SELECT a.`criado_em`,
       a.`corpo`,
       a.`estrutura_id`,
       a.`tipo`,
       a.`comentario`,
       a.`versao_conteudo`,
       IF(a.`sub_hash` = REPEAT('0', 64), 'anonimizado', LEFT(a.`sub_hash`, 8)) AS autor
  FROM `atlas_apontamento` a
 WHERE a.`criado_em` >= @desde
   AND (@estrutura IS NULL
        OR a.`estrutura_id` = CONVERT(@estrutura USING utf8mb4) COLLATE utf8mb4_unicode_ci)
   AND (@corpo IS NULL
        OR a.`corpo` = CONVERT(@corpo USING utf8mb4) COLLATE utf8mb4_unicode_ci)
 ORDER BY a.`corpo`, a.`estrutura_id`, a.`criado_em` DESC, a.`id` DESC;
