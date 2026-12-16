import { expect, test, type Page } from '@playwright/test';
import { auditarAxe, entrar, semRolagemHorizontal, vigiarCsp } from './apoio';

/**
 * Atlas de anatomia 3D (ADR-0028; prova de conceito) contra o container real (AUTH_MODE=stub,
 * migrações 000–019), com os ativos gerados por `ferramentas/atlas` dentro da imagem
 * (`docs/ATLAS.md`). Precisa da flag ligada no banco de TESTE:
 *   UPDATE feature_flag SET ligada = 1 WHERE chave = 'atlas_anatomia';
 * Sem ela os cenários "ligada" são pulados e o cenário "desligada" roda (regra 19).
 *
 * O que só o navegador de verdade prova: a CSP inalterada aceita o three e os GLB (sem WASM,
 * sem `blob:`, sem inline), o modelo desenha, e os ativos saem com cache imutável.
 */

const ROTA = '/area/atlas';
const ATIVOS = '/static/spa/atlas/';
/** PNG do palco só com o fundo fica em poucos kB; com o esqueleto desenhado passa muito disto. */
const MINIMO_CAPTURA_COM_MODELO = 12_000;

async function flagLigada(page: Page): Promise<boolean> {
  const sessao = (await (await page.request.get('/api/v1/sessao')).json()) as { flags?: Record<string, boolean> };
  expect(sessao.flags, 'aplique sql/019 no banco de teste').toHaveProperty('atlas_anatomia');
  return sessao.flags?.atlas_anatomia === true;
}

function vigiarAtivos(page: Page): string[] {
  const pedidos: string[] = [];
  page.on('request', (pedido) => {
    const url = new URL(pedido.url());
    if (url.pathname.startsWith(ATIVOS)) pedidos.push(`${url.pathname}${url.search}`);
  });
  return pedidos;
}

test('flag desligada: a rota não existe e nenhum ativo do atlas é pedido', async ({ page }) => {
  const pedidos = vigiarAtivos(page);
  await entrar(page, 'Efetivo', ROTA);
  test.skip(await flagLigada(page), 'a flag atlas_anatomia está ligada neste banco');
  await expect(page.getByRole('heading', { level: 1, name: 'Página não encontrada' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Atlas/ })).toHaveCount(0);
  expect(pedidos).toEqual([]);
});

test('flag ligada: o modelo desenha sob a CSP atual, a busca leva à estrutura e a tela passa no axe', async ({ page }, info) => {
  const violacoes = await vigiarCsp(page);
  const pedidos = vigiarAtivos(page);
  const errosDePagina: string[] = [];
  page.on('pageerror', (erro) => errosDePagina.push(erro.message));

  await entrar(page, 'Efetivo', ROTA);
  test.skip(!(await flagLigada(page)), 'ligue atlas_anatomia no banco de teste');

  await expect(page.getByRole('heading', { level: 1, name: 'Atlas de anatomia' })).toBeVisible();
  // Fora dos menus durante a prova de conceito: só se chega pela URL.
  await expect(page.getByRole('link', { name: /Atlas de anatomia/ })).toHaveCount(0);
  await expect(page.getByText(/Prévia em teste\./)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();

  // O Chromium do e2e desenha WebGL 2 por software: o modelo tem de aparecer de verdade.
  const modelo = page.getByRole('img', { name: /Modelo 3D do corpo humano/ });
  await expect(modelo).toBeVisible();
  const medicao = page.locator('.atlas__medicao');
  await expect(medicao.getByText(/^\d[\d.]* ms$/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Baixando…')).toHaveCount(0);
  await expect(medicao.getByText(/^[1-9][\d.]*$/)).toBeVisible();

  // Só o sistema inicial foi baixado, no nível leve, com a versão na URL (cache imutável).
  const malhas = pedidos.filter((p) => p.includes('.glb'));
  expect(malhas).toHaveLength(1);
  expect(malhas[0]).toMatch(/^\/static\/spa\/atlas\/esqueleto-leve\.glb\?v=[0-9a-f]{16}$/);
  const resposta = await page.request.get(malhas[0] ?? '');
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()['cache-control']).toContain('immutable');
  const manifesto = await page.request.get(`${ATIVOS}manifesto.json`);
  expect(manifesto.headers()['cache-control'] ?? '').not.toContain('immutable');

  // O canvas não é uma imagem vazia. O buffer do WebGL é limpo depois de cada composição, então
  // a conferência é pela captura de tela: um fundo liso comprime para poucos kB, o modelo não.
  const captura = await modelo.screenshot({ path: info.outputPath('atlas-esqueleto.png') });
  expect(captura.length, 'o canvas deveria ter o modelo desenhado').toBeGreaterThan(MINIMO_CAPTURA_COM_MODELO);

  // Busca sem acento → ficha com português, latim e lado; isolar muda o modelo.
  const busca = page.getByRole('combobox', { name: 'Buscar estrutura' });
  await busca.fill('femur');
  await page.getByRole('option', { name: /^Fêmur \(lado esquerdo\)/ }).click();
  const ficha = page.locator('.atlas__ficha');
  await expect(ficha.getByRole('heading', { level: 3, name: 'Fêmur' })).toBeVisible();
  await expect(ficha.getByText('Os femoris')).toBeVisible();
  await expect(ficha.getByText('Esquerdo', { exact: true })).toBeVisible();
  await ficha.getByRole('button', { name: 'Isolar' }).click();
  await expect(page.getByText(/Mostrando só:/)).toContainText('Fêmur (lado esquerdo)');
  await page.screenshot({ path: info.outputPath('atlas-femur-isolado.png') });
  await page.getByRole('button', { name: 'Mostrar tudo' }).first().click();
  await expect(page.getByText(/Mostrando só:/)).toHaveCount(0);

  // Estrutura de um sistema desligado: liga o sistema e baixa a malha dele.
  await busca.fill('aorta ascendente');
  await page.getByRole('option').first().click();
  await expect(page.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
  await expect.poll(() => pedidos.filter((p) => p.includes('arterias-leve.glb')).length).toBe(1);
  await expect(page.getByText('Baixando…')).toHaveCount(0);
  await page.getByRole('button', { name: 'Enquadrar tudo' }).click();
  await page.screenshot({ path: info.outputPath('atlas-esqueleto-arterias.png') });

  // Créditos exigidos pelas licenças, sem link externo fora da allowlist.
  await page.getByRole('button', { name: 'Créditos e licenças' }).click();
  const creditos = page.getByRole('dialog', { name: 'Créditos e licenças' });
  await expect(creditos.getByText(/BodyParts3D/).first()).toBeVisible();
  await expect(creditos.getByText(/CC BY-SA 4\.0/).first()).toBeVisible();
  await expect(creditos.getByRole('link')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(creditos).toHaveCount(0);

  await semRolagemHorizontal(page);
  expect(await auditarAxe(page)).toEqual([]);

  // Medição da prova de conceito: ao fechar a aba o evento sai na hora e o servidor o recebe.
  // O corpo da resposta de um `fetch` com `keepalive` não fica disponível ao teste; que o
  // catálogo aceita estas chaves e valores está em `tests/test_fase1_unidades.py`.
  const [medicaoEnviada] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/uso') && (r.request().postData() ?? '').includes('atlas_medicao'),
    ),
    page.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'));
    }),
  ]);
  expect(medicaoEnviada.status()).toBe(202);
  const enviado = JSON.parse(medicaoEnviada.request().postData() ?? '{}') as {
    eventos: { acao: string; detalhes?: Record<string, unknown> }[];
  };
  const detalhes = enviado.eventos.find((e) => e.acao === 'atlas_medicao')?.detalhes ?? {};
  expect(detalhes).toMatchObject({ webgl: '2', nivel: 'leve', sistemas: 2 });
  expect(Number(detalhes.ms_primeiro_quadro)).toBeGreaterThan(0);
  expect(errosDePagina).toEqual([]);
  expect(violacoes).toEqual([]);
});
