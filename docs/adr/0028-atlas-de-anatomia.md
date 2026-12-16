# ADR-0028: Atlas de anatomia 3D próprio — dados abertos, ativos estáticos e CSP inalterada (prova de conceito)

- **Status:** Aceita (para a prova de conceito; a v1 depende dos números e do parecer jurídico)
- **Data:** 2026-12-16
- **Decisores:** Sistemas TI (William) · Claude Code (Vitrine/Sentinela/Integrador/Maestro/Atlas/Estivador)
- **Relacionadas:** ADR-0001 (SPA servida pelo FastAPI), ADR-0007 e ADR-0021 (flags), ADR-0012 (`evento_uso`),
  ADR-0013 (CSP sem inline), ADR-0017 (visual dos mockups). Fontes e licenças em
  `ferramentas/atlas/fontes/FONTES.md`; operação em `docs/ATLAS.md`.

## Contexto

A ideia veio do EasyAnat (easyanat.com): o associado, sobretudo o acadêmico e o recém-formado, entrar na
Minha APM e ter onde consultar o corpo humano. O EasyAnat não pode ser embutido (`X-Frame-Options:
SAMEORIGIN`, `frame-ancestors 'self'`), é gratuito para qualquer pessoa e não tem programa institucional:
um link para lá não seria benefício de associado. O William decidiu em 16/12/2026 **construir um atlas
próprio**, usando só a ideia.

O tema está **fora da spec v2** da agência: não há página, mockup nem requisito. Entra como iniciativa à
parte, no mesmo molde da linha "2+" do plano de execução.

Restrições que já existiam e que o desenho respeita: a CSP não aceita WASM, `blob:`, inline nem CDN
(ADR-0013, `scripts/csp_check.py`); `/static/` é público; o bundle inicial tem teto de 250 kB; nenhum
número ou conteúdo sem fonte chega ao associado (regra 19).

## Decisão

Decisões do William em 16/12/2026: escopo da v1 = **modelo 3D com busca** (sem imagens de exame, sem quiz);
nomes em português **publicados como rascunho, com aviso**; começar por **prova de conceito**.

1. **Dados abertos, com a prova da licença guardada.** Geometria e hierarquia do **BodyParts3D 4.0**
   (DBCLS, CC BY 4.0). Nomes em português e latim da tabela de termos TA2 do **Z-Anatomy** (CC BY-SA 4.0
   na captura de 16/12/2026, commit fixado), ligados às estruturas pelo **Wikidata** (CC0). Cada fonte fica
   em `ferramentas/atlas/fontes/` com data, sha256 e o texto da licença daquele dia.
2. **Nada do EasyAnat nem de atlas comercial.** Nem texto, nem anotação, nem tela.
3. **Nenhuma malha do Z-Anatomy.** O modelo deles inclui peças de terceiros sob licença não comercial, e o
   autor afirma que integrar o modelo num aplicativo exige abrir o código. Usamos só a tabela de termos.
4. **Pipeline offline, fora da imagem** (`ferramentas/atlas/`): `preparar.py` (biblioteca padrão) confere os
   resumos, baixa as malhas com sha256 fixado, classifica cada estrutura num de 12 sistemas e junta os nomes;
   `converter.mjs` gera um GLB por sistema em dois níveis de detalhe. Dependências do pipeline ficam em
   `ferramentas/atlas/package.json`, nunca no `frontend/package.json`.
5. **Ativos estáticos na própria origem**, em `/static/spa/atlas/`: `manifesto.json`, `indice.json`,
   `termos-pt.json` e os `.glb`. O manifesto traz tamanho e sha256 de cada arquivo; a página confere os dois
   antes de usar qualquer byte e pede cada arquivo com `?v=<sha>`, que o middleware de cache existente serve
   como imutável. **O backend não muda.** Os ativos não vão para o git (`frontend/public/atlas/` é ignorado):
   quem constrói a imagem roda o pipeline antes (`docs/ATLAS.md`).
6. **A CSP não muda.** GLB sem textura, sem material e sem extensão de compressão (só
   `KHR_mesh_quantization`): nada de Draco nem meshopt, que precisariam de WASM. `three` em versão exata
   (0.187.0), importado só pelo pedaço lazy da rota.
7. **Tabela de nomes separada das malhas.** `termos-pt.json` sai sob CC BY-SA 4.0, com atribuição e nota de
   alterações dentro do arquivo; `indice.json` e os GLB, sob CC BY 4.0. A tela "Créditos e licenças" mostra
   as duas atribuições. Os endereços das licenças vão como texto: a allowlist de links externos não muda.
8. **Atrás da flag `atlas_anatomia`** (`sql/019`, nasce desligada) **e fora dos menus** (`foraDoMenu` em
   `rotas.ts`): na prova de conceito só se chega por `/area/atlas`, e só com a flag ligada.
9. **O atlas não guarda nada por associado.** Sem tabela, sem endpoint, sem GRANT. A única escrita é uma
   ação `atlas_medicao` por visita em `evento_uso`, só com números do aparelho (classe, suporte a WebGL,
   nível, sistemas, ms até a primeira imagem, quadros por segundo, MB, triângulos). **Nada do que foi
   consultado é registrado.**
10. **Tudo o que o modelo faz também se faz por texto.** Busca, lista por sistema e botões de girar e
    aproximar: quem usa teclado ou leitor de tela, ou está num aparelho sem WebGL 2, tem o mesmo conteúdo.
    Sem movimento automático; o modelo só redesenha quando algo muda.
11. **Aviso fixo na tela:** prévia em teste, conteúdo para estudo, nomes em português em revisão. A ficha de
    cada estrutura diz de onde veio o nome (ponte pelo identificador, correspondência pelo nome, Wikidata)
    ou que ainda não há nome em português.

## Consequências

### Positivas
- Recurso próprio, na cara da Minha APM, sem depender de terceiro em tempo de execução nem de contrato.
- Nenhuma superfície nova de ataque no servidor: são arquivos estáticos e uma flag.
- Licenças documentadas com evidência datada; o que é CC BY-SA fica isolado num arquivo.

### Negativas / riscos
- **Conteúdo CC BY-SA dentro de uma área logada.** A tabela de nomes precisa poder ser copiada e
  redistribuída por quem a recebe; o termo de uso da Minha APM precisa dizer isso. **Bloqueia abrir a
  todos** (P-91).
- **Nomes não revisados.** Na prova, 65,2 % das estruturas têm nome próprio em português; o resto aparece
  em inglês, 195 delas com o nome do grupo. A tradução da fonte não passou por revisão da área científica
  (P-92).
- **Só o corpo masculino**, e a segmentação da fonte não tem revisão clínica formal (P-96).
- **Imagem maior:** +39,6 MB na camada da SPA. Mantido na prova; na v1 decide-se onde os ativos moram (P-94).
- **Pedaço de JavaScript de 671 kB** (169 kB comprimido) para a rota do atlas. Não entra no bundle inicial
  (237,6 kB), mas passa do limite de aviso do Vite.
- **Mais um passo no build:** sem rodar o pipeline, a imagem sai sem os ativos e a tela mostra "o atlas
  ainda não está disponível" (com a flag desligada, ninguém vê).
- **Sem mockup da agência** para esta tela: a prova usa os componentes e tokens atuais (P-93).

### Obrigações decorrentes
- Não atualizar o `TA2.csv` a partir do repositório do Z-Anatomy depois de 31/12/2026 sem parecer: o autor
  anuncia licença não comercial para o que publicar a partir de 2027 (`FONTES.md` §2).
- `scripts/csp_check.py` segue inalterado e conforme; o e2e do atlas falha em qualquer violação de CSP.
- Pendências P-91 a P-97. A v1 (item de menu, canal para apontar erro, eventos de produto) tem plano próprio.

## Critérios de saída da prova de conceito

| Medida | Meta | Estado em 16/12/2026 |
|---|---|---|
| Transferência do corpo inteiro, nível leve | ≤ 40 MB | **9,0 MB** (5,8 MB com gzip) |
| Bundle inicial | ≤ 250 kB | **237,6 kB** |
| Violações de CSP | zero | **zero** (e2e nos 3 viewports, `csp_check` conforme) |
| Cobertura de nome em português | medida, sem meta | **65,2 %** próprios; 11,8 % só do grupo; 23,0 % só em inglês |
| Primeiro sistema interativo, Android intermediário em 4G | ≤ 5 s | **a medir em aparelho real** |
| Fluidez ao girar com 3 sistemas, celular intermediário | ≥ 30 quadros/s | **a medir em aparelho real** |
| Todos os sistemas no iPhone | sem recarga por memória | **a medir em aparelho real** |

Se a fluidez ou a memória não baterem: mais simplificação, corte por região, `BatchedMesh` por sistema. Só
em último caso meshopt com `'wasm-unsafe-eval'`, que exige ADR nova sobre a ADR-0013.

## Alternativas rejeitadas

- **Embutir o EasyAnat ou apontar para ele.** Não embute (cabeçalhos) e é aberto a qualquer pessoa.
- **Malhas do Z-Anatomy.** Mais ricas, mas com peças não comerciais e exigência de abrir o código.
- **Draco ou meshopt.** Arquivos menores, mas precisam de WASM na CSP; o nível leve já fica em 9 MB sem isso.
- **Ativos pela API, atrás da sessão.** O conteúdo é público por licença; passar pela API custaria worker e
  impediria o cache imutável. Fica em estático.
- **Esperar a revisão dos nomes antes de publicar.** Decisão do William: rascunho com aviso.
- **Licenciar um atlas comercial.** Custo recorrente e conteúdo fora do nosso controle; não avaliado a fundo.
