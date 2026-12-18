import { expect, test, type Page } from '@playwright/test';
import { auditarAxe, entrar, semRolagemHorizontal, vigiarCsp } from './apoio';

/**
 * Atlas de anatomia 3D (ADR-0028, ADR-0029, ADR-0031) contra o container real (AUTH_MODE=stub,
 * migrações 000–021), com os ativos gerados por `ferramentas/atlas` dentro da imagem (`docs/ATLAS.md`).
 * Precisa da flag ligada no banco de TESTE:
 *   UPDATE feature_flag SET ligada = 1 WHERE chave = 'atlas_anatomia';
 * Sem ela os cenários "ligada" são pulados e o cenário "desligada" roda (regra 19).
 *
 * O que só o navegador de verdade prova: a CSP inalterada aceita o three, a luz de ambiente gerada
 * na placa de vídeo e os GLB (sem WASM, sem `blob:`, sem inline); o modelo desenha; o voo da câmera
 * não quebra nada; o endereço com a estrutura no fragmento reabre no mesmo ponto; os links de
 * atribuição saem pela allowlist; o aviso de erro grava no banco; os ativos têm cache imutável; o
 * segundo corpo (feminino, de outra fonte, com identificadores UBERON) passa pelo mesmo caminho.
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

/**
 * Envios de uso recusados pelo servidor. O envio é silencioso para quem usa, então um 400 aqui só
 * aparece como dado que falta depois: em 17/12/2026 a `atlas_medicao` da v1 levava mais chaves do
 * que a rota aceitava e o lote inteiro se perdia em produção sem nenhum sinal na tela.
 */
function vigiarUsoRecusado(page: Page): string[] {
  const recusas: string[] = [];
  page.on('response', (resposta) => {
    if (resposta.url().endsWith('/api/v1/uso') && resposta.status() >= 400) {
      recusas.push(`${resposta.status()} ${resposta.request().postData() ?? ''}`.slice(0, 400));
    }
  });
  return recusas;
}

/**
 * Auditoria axe com a página no topo. Abaixo de 900 px o botão do menu acompanha a rolagem
 * (ADR-0030) e, conforme onde a rolagem parou, cobre metade de uma caixa de sistema: o axe então
 * mede só o pedaço descoberto e acusa `target-size`, num corpo como no outro. O resultado dependia
 * de onde o passo anterior deixou a página; no topo o botão está no cabeçalho e nada fica sob ele.
 */
async function auditarNoTopo(page: Page): Promise<string[]> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  return auditarAxe(page);
}

const fragmento = (page: Page) => new URL(page.url()).hash;
/** Identificador de estrutura (FMA nos dois corpos, UBERON só no feminino). */
const ID_ESTRUTURA = /(?:FMA|UBERON)\d/;
const AVISO_FEMININO = 'A fonte aberta do corpo feminino não tem crânio, costelas, membros nem músculos. Para o corpo inteiro, use o masculino.';

interface EventoDeUso {
  acao: string;
  detalhes?: Record<string, unknown>;
}

/** Eventos de uso que a página mandou (o envio é em lote e silencioso). */
function vigiarUso(page: Page): EventoDeUso[] {
  const eventos: EventoDeUso[] = [];
  page.on('request', (pedido) => {
    if (!pedido.url().endsWith('/api/v1/uso')) return;
    const corpo = JSON.parse(pedido.postData() ?? '{}') as { eventos?: EventoDeUso[] };
    eventos.push(...(corpo.eventos ?? []));
  });
  return eventos;
}

test('flag desligada: a rota não existe, não aparece no menu e nenhum ativo do atlas é pedido', async ({ page }) => {
  const pedidos = vigiarAtivos(page);
  await entrar(page, 'Efetivo', ROTA);
  test.skip(await flagLigada(page), 'a flag atlas_anatomia está ligada neste banco');
  await expect(page.getByRole('heading', { level: 1, name: 'Página não encontrada' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Atlas/ })).toHaveCount(0);
  expect(pedidos).toEqual([]);
});

test('flag ligada: modelo, ficha com texto e fonte, navegação, endereço e aviso de erro, sob a CSP atual', async ({ page }, info) => {
  test.setTimeout(180_000);
  const violacoes = await vigiarCsp(page);
  const pedidos = vigiarAtivos(page);
  const usoRecusado = vigiarUsoRecusado(page);
  const errosDePagina: string[] = [];
  page.on('pageerror', (erro) => errosDePagina.push(erro.message));
  // O servidor nunca recebe a estrutura consultada: nem no caminho, nem na consulta de pedido algum.
  const pedidosComEstrutura: string[] = [];
  page.on('request', (pedido) => {
    const url = new URL(pedido.url());
    if (url.origin === new URL(page.url()).origin && ID_ESTRUTURA.test(`${url.pathname}${url.search}`)) pedidosComEstrutura.push(pedido.url());
  });

  await entrar(page, 'Efetivo', ROTA);
  test.skip(!(await flagLigada(page)), 'ligue atlas_anatomia no banco de teste');

  await expect(page.getByRole('heading', { level: 1, name: 'Atlas de anatomia' })).toBeVisible();
  // Carga a frio: o pedaço da rota, o manifesto, o índice e os nomes vêm antes do conteúdo da página.
  await expect(page.getByText('Conteúdo para estudo. Não orienta conduta. Nomes e textos em revisão.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/Prévia em teste|Medição da prévia/)).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    // No menu lateral, logo depois de "Notícias e ciência".
    const itens = await page.getByRole('navigation', { name: 'Menu principal' }).getByRole('link').allTextContents();
    const nomes = itens.map((texto) => texto.trim());
    expect(nomes.indexOf('Atlas de anatomia')).toBe(nomes.indexOf('Notícias e ciência') + 1);
  }

  // O Chromium do e2e desenha WebGL 2 por software: o modelo tem de aparecer de verdade. O sistema
  // inicial entra no nível leve e sobe sozinho para o detalhado, os dois com a versão na URL.
  const modelo = page.getByRole('img', { name: /Modelo 3D do corpo humano/ });
  await expect(modelo).toBeVisible();
  await expect.poll(() => pedidos.filter((p) => p.includes('.glb')).length, { timeout: 60_000 }).toBe(2);
  const malhas = pedidos.filter((p) => p.includes('.glb'));
  expect(malhas[0]).toMatch(/^\/static\/spa\/atlas\/esqueleto-leve\.glb\?v=[0-9a-f]{16}$/);
  expect(malhas[1]).toMatch(/^\/static\/spa\/atlas\/esqueleto-detalhado\.glb\?v=[0-9a-f]{16}$/);
  await expect(page.getByText('Baixando…')).toHaveCount(0);
  const resposta = await page.request.get(malhas[1] ?? '');
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()['cache-control']).toContain('immutable');
  const manifesto = await page.request.get(`${ATIVOS}manifesto.json`);
  expect(manifesto.headers()['cache-control'] ?? '').not.toContain('immutable');
  expect(pedidos.some((p) => /descricoes-pt\.json\?v=[0-9a-f]{16}$/.test(p))).toBe(true);

  // O canvas não é uma imagem vazia. O buffer do WebGL é limpo depois de cada composição, então
  // a conferência é pela captura de tela: um fundo liso comprime para poucos kB, o modelo não.
  await page.waitForTimeout(1500);
  const captura = await modelo.screenshot({ path: info.outputPath('atlas-esqueleto.png') });
  expect(captura.length, 'o canvas deveria ter o modelo desenhado').toBeGreaterThan(MINIMO_CAPTURA_COM_MODELO);

  // Busca sem acento → ficha com nomes, onde fica, texto e fonte; a câmera voa até a estrutura.
  const busca = page.getByRole('combobox', { name: 'Buscar estrutura' });
  await busca.fill('femur');
  await page.getByRole('option', { name: /^Fêmur \(lado esquerdo\)/ }).click();
  const ficha = page.locator('.atlas__ficha');
  await expect(ficha.getByRole('heading', { level: 3, name: 'Fêmur' })).toBeFocused();
  await expect(ficha.getByText('Os femoris')).toBeVisible();
  await expect(ficha.getByText('Esquerdo', { exact: true })).toBeVisible();
  await expect(ficha.locator('.atlas__texto p').nth(0)).toContainText(/fêmur/i);
  const artigo = ficha.getByRole('link', { name: /«Fêmur»/ });
  await expect(artigo).toHaveAttribute('href', /^https:\/\/pt\.wikipedia\.org\/w\/index\.php\?oldid=\d+$/);
  await expect(artigo).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(ficha.getByRole('link', { name: /CC BY-SA 4\.0/ })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
  await expect(ficha.getByRole('link', { name: /autores/ })).toHaveAttribute('href', /^https:\/\/pt\.wikipedia\.org\/w\/index\.php\?curid=\d+&action=history$/);
  expect(fragmento(page)).toBe('#e=FMA24475&s=esqueleto');
  await page.waitForTimeout(900); // o voo dura menos de meio segundo
  await page.screenshot({ path: info.outputPath('atlas-femur-raio-x.png') });

  // Navegação pela ficha: a região a que o osso pertence, e o botão voltar do navegador.
  await ficha.getByRole('button', { name: 'Coxa' }).click();
  await expect(ficha.getByRole('heading', { level: 3, name: 'Coxa' })).toBeFocused();
  await expect(ficha.getByText(/^\d+ estruturas?$/)).toBeVisible();
  expect(fragmento(page)).toMatch(/^#e=FMA\d+&s=esqueleto$/);
  expect(fragmento(page)).not.toContain('FMA24475');
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('atlas-coxa.png') });
  await page.goBack();
  await expect(ficha.getByRole('heading', { level: 3, name: 'Fêmur' })).toBeVisible();
  expect(fragmento(page)).toBe('#e=FMA24475&s=esqueleto');

  // Isolar muda o modelo; mostrar tudo desfaz.
  await ficha.getByRole('button', { name: 'Isolar' }).click();
  await expect(page.getByText(/Mostrando só:/)).toContainText('Fêmur (lado esquerdo)');
  await page.screenshot({ path: info.outputPath('atlas-femur-isolado.png') });
  await page.getByRole('button', { name: 'Mostrar tudo' }).first().click();
  await expect(page.getByText(/Mostrando só:/)).toHaveCount(0);

  // Aviso de erro: grava (201) e o toast confirma; o mesmo aviso de novo esbarra no limite do dia.
  // Num banco de teste em que este aviso já existe (segunda rodada no mesmo dia), a primeira tentativa
  // já responde 429: os dois caminhos são válidos e conferidos.
  await ficha.getByRole('button', { name: 'Apontar erro' }).click();
  const apontar = page.getByRole('dialog', { name: 'Apontar erro' });
  await apontar.getByRole('radio', { name: 'Texto descritivo' }).check();
  await apontar.getByRole('textbox', { name: /O que está errado/ }).fill(`Conferência automática do atlas (${info.project.name}).`);
  const [primeira] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/v1/atlas/apontamentos')),
    apontar.getByRole('button', { name: 'Enviar aviso' }).click(),
  ]);
  expect([201, 429]).toContain(primeira.status());
  const corpoEnviado = JSON.parse(primeira.request().postData() ?? '{}') as Record<string, unknown>;
  expect(corpoEnviado).toMatchObject({ estrutura: 'FMA24475', corpo: 'm', tipo: 'texto' });
  expect(String(corpoEnviado.versao)).toMatch(/^[0-9a-f]{16}$/);
  if (primeira.status() === 201) {
    await expect(apontar).toHaveCount(0);
    await expect(page.getByText('Aviso registrado. Obrigado por ajudar na revisão.')).toBeVisible();
    await ficha.getByRole('button', { name: 'Apontar erro' }).click();
    await apontar.getByRole('radio', { name: 'Texto descritivo' }).check();
    const [segunda] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/v1/atlas/apontamentos')),
      apontar.getByRole('button', { name: 'Enviar aviso' }).click(),
    ]);
    expect(segunda.status()).toBe(429);
  }
  await expect(apontar.getByRole('alert')).toBeVisible();
  expect(await auditarNoTopo(page)).toEqual([]);
  await apontar.getByRole('button', { name: 'Cancelar' }).click();
  await expect(apontar).toHaveCount(0);

  // Estrutura de um sistema desligado: liga o sistema e baixa a malha dele.
  await busca.fill('aorta ascendente');
  await page.getByRole('option').first().click();
  await expect(page.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
  await expect.poll(() => pedidos.filter((p) => p.includes('arterias-leve.glb')).length).toBe(1);
  await expect.poll(() => pedidos.filter((p) => p.includes('arterias-detalhado.glb')).length, { timeout: 60_000 }).toBe(1);
  await expect(page.getByText('Baixando…')).toHaveCount(0);
  expect(fragmento(page)).toBe('#e=FMA3736&s=arterias,esqueleto');
  await page.getByRole('button', { name: 'Enquadrar tudo' }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('atlas-esqueleto-arterias.png') });

  // Créditos exigidos pelas licenças; a licença sai por link seguro (allowlist).
  await page.getByRole('button', { name: 'Créditos e licenças' }).click();
  const creditos = page.getByRole('dialog', { name: 'Créditos e licenças' });
  await expect(creditos.getByText(/BodyParts3D/).first()).toBeVisible();
  await expect(creditos.getByText(/Wikipédia em português/)).toBeVisible();
  await expect(creditos.getByRole('link', { name: /CC BY-SA 4\.0/ })).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(creditos).toHaveCount(0);

  await semRolagemHorizontal(page);
  expect(await auditarNoTopo(page)).toEqual([]);

  // Gestos da câmera: a roda aproxima e o arrasto com Command (ou Shift) desloca a vista. Os dois
  // reancoram o ponto de giro na superfície sob o cursor (`atlas/pivo.ts`); sem isso, depois de
  // algum tempo de navegação o deslocamento deixava de ter efeito (relato de 17/12/2026; a medida
  // do efeito está na simulação descrita em `docs/CONCLUIDO.md`). Aqui: os dois gestos mudam a imagem
  // e nenhum quebra a página.
  await expect(page.getByText(/Para deslocar a vista, arraste segurando Shift/)).toBeVisible();
  await modelo.scrollIntoViewIfNeeded();
  const caixa = await modelo.boundingBox();
  if (!caixa) throw new Error('o palco do modelo deveria estar na tela');
  const centro = { x: caixa.x + caixa.width / 2, y: caixa.y + caixa.height / 2 };
  const imagemMudou = async (anterior: Buffer): Promise<Buffer> => {
    let atual = anterior;
    await expect
      .poll(async () => {
        atual = await modelo.screenshot();
        return atual.equals(anterior);
      }, { timeout: 20_000 })
      .toBe(false);
    return atual;
  };
  // A medição sai sozinha depois de uns três segundos de arrasto acumulado. No desenho por software
  // cada quadro demora, e os gestos abaixo já podem somar esse tempo: a espera é armada antes deles.
  let medicaoChegou = false;
  const esperaDaMedicao = page
    .waitForResponse((r) => r.url().endsWith('/api/v1/uso') && (r.request().postData() ?? '').includes('atlas_medicao'), {
      timeout: 120_000,
    })
    .finally(() => {
      medicaoChegou = true;
    });
  // Um erro aqui é relatado no `await` lá embaixo; isto só evita o aviso de rejeição sem tratador.
  esperaDaMedicao.catch(() => undefined);
  await page.waitForTimeout(800);
  const antesDosGestos = await modelo.screenshot();
  await page.mouse.move(centro.x, centro.y);
  for (let passo = 0; passo < 12; passo += 1) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(40);
  }
  await imagemMudou(antesDosGestos);
  // Espera o desenho assentar para a comparação seguinte ser só do deslocamento.
  await page.waitForTimeout(800);
  const depoisDaRoda = await modelo.screenshot();
  await page.keyboard.down('Meta');
  await page.mouse.down();
  await page.mouse.move(centro.x + 60, centro.y + 20, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Meta');
  await imagemMudou(depoisDaRoda);
  // O deslocamento é um arrasto, não um toque: a ficha aberta continua a mesma.
  await expect(ficha.getByRole('heading', { level: 3, name: 'Aorta ascendente' })).toBeVisible();
  await page.getByRole('button', { name: 'Enquadrar tudo' }).click();
  await page.waitForTimeout(900);

  // Medição: já com os quadros por segundo, que é a forma com mais chaves (a que a rota recusava em
  // 17/12/2026). Se os gestos acima não bastaram, o arrasto segue até o envio: o acabamento pode
  // cair para o simples no meio, e aí a contagem da fluidez recomeça. O envio ao fechar a aba
  // (`pagehide`) está em `pages/Atlas.test.tsx`.
  if (!medicaoChegou) {
    await page.mouse.move(centro.x, centro.y);
    await page.mouse.down();
    for (let passo = 0; !medicaoChegou && passo < 1200; passo += 1) {
      await page.mouse.move(centro.x + 30 * Math.sin(passo / 6), centro.y + 8 * Math.cos(passo / 9));
      await page.waitForTimeout(50);
    }
    await page.mouse.up();
  }
  const medicaoEnviada = await esperaDaMedicao;
  expect(medicaoEnviada.status()).toBe(202);
  const enviado = JSON.parse(medicaoEnviada.request().postData() ?? '{}') as {
    eventos: { acao: string; detalhes?: Record<string, unknown> }[];
  };
  const detalhes = enviado.eventos.find((e) => e.acao === 'atlas_medicao')?.detalhes ?? {};
  expect(detalhes).toMatchObject({ webgl: '2', nivel: 'detalhado', sistemas: 2, corpo: 'm' });
  expect(['fisico', 'simples']).toContain(detalhes.acabamento);
  expect(Number(detalhes.ms_primeiro_quadro)).toBeGreaterThan(0);
  expect(Number(detalhes.qps), 'a medição depois do arrasto leva os quadros por segundo').toBeGreaterThan(0);
  expect(Object.keys(detalhes).length).toBeGreaterThanOrEqual(10);

  // Medição de saída: o que é ligado depois da primeira medição fica registrado quando a página sai
  // da tela (em 18/12/2026 a medição do iPhone saiu com 2 sistemas e os outros foram ligados depois).
  // `click()` e não `check()`: a caixa reflete o endereço, e a navegação entra como transição; com a
  // cena desenhando, o `check()` lê o estado antes de ela assentar e acusa que nada mudou.
  const coracao = page.getByRole('checkbox', { name: /Coração/ });
  await coracao.click();
  await expect(coracao).toBeChecked();
  await expect(page.getByText('Baixando…')).toHaveCount(0, { timeout: 30_000 });
  const esperaDaSaida = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/uso') && (r.request().postData() ?? '').includes('atlas_medicao'),
    { timeout: 30_000 },
  );
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const saida = await esperaDaSaida;
  expect(saida.status()).toBe(202);
  const enviadoNaSaida = JSON.parse(saida.request().postData() ?? '{}') as typeof enviado;
  const detalhesDaSaida = enviadoNaSaida.eventos.find((e) => e.acao === 'atlas_medicao')?.detalhes ?? {};
  expect(detalhesDaSaida).toMatchObject({ webgl: '2', sistemas: 3, ms_primeiro_quadro: detalhes.ms_primeiro_quadro });
  expect(Number(detalhesDaSaida.triangulos_mil)).toBeGreaterThan(Number(detalhes.triangulos_mil));
  // Nenhum evento de uso do atlas carrega a estrutura consultada nem o termo buscado.
  expect(JSON.stringify([...enviado.eventos, ...enviadoNaSaida.eventos].filter((e) => e.acao.startsWith('atlas_')))).not.toMatch(
    /FMA|femur|aorta/i,
  );
  expect(pedidosComEstrutura).toEqual([]);
  expect(usoRecusado).toEqual([]);
  expect(errosDePagina).toEqual([]);
  expect(violacoes).toEqual([]);
});

test('flag ligada: endereço com a estrutura no fragmento reabre no mesmo ponto', async ({ page }) => {
  const violacoes = await vigiarCsp(page);
  const pedidos = vigiarAtivos(page);
  const usoRecusado = vigiarUsoRecusado(page);
  // Entra por outra tela: abrir o atlas sem fragmento carregaria o sistema padrão (o esqueleto),
  // e o que se prova aqui é que o endereço manda no que é carregado.
  await entrar(page, 'Efetivo', '/area');
  test.skip(!(await flagLigada(page)), 'ligue atlas_anatomia no banco de teste');

  await page.goto(`${ROTA}#e=FMA3736&s=arterias,coracao`);
  const ficha = page.locator('.atlas__ficha');
  // Carga a frio: o pedaço da rota, o manifesto, o índice e os nomes vêm antes da ficha.
  await expect(ficha.getByRole('heading', { level: 3, name: 'Aorta ascendente' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Coração/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Ossos e cartilagens/ })).not.toBeChecked();
  await expect.poll(() => pedidos.some((p) => p.includes('arterias-leve.glb')), { timeout: 60_000 }).toBe(true);
  expect(pedidos.some((p) => p.includes('esqueleto-'))).toBe(false);

  // Endereço adulterado: nada é confiado, a página abre e avisa.
  await page.goto(`${ROTA}#e=FMA9999999&s=inventado`);
  await page.reload();
  await expect(page.getByText(/aponta para uma estrutura que não está no atlas/)).toBeVisible({ timeout: 30_000 });
  expect(usoRecusado).toEqual([]);
  expect(violacoes).toEqual([]);
});

test('flag ligada: corpo feminino, do seletor ao aviso de erro, com endereço próprio', async ({ page }, info) => {
  test.setTimeout(180_000);
  const violacoes = await vigiarCsp(page);
  const pedidos = vigiarAtivos(page);
  const usoRecusado = vigiarUsoRecusado(page);
  const uso = vigiarUso(page);
  const errosDePagina: string[] = [];
  page.on('pageerror', (erro) => errosDePagina.push(erro.message));
  const pedidosComEstrutura: string[] = [];
  page.on('request', (pedido) => {
    const url = new URL(pedido.url());
    if (url.origin === new URL(page.url()).origin && ID_ESTRUTURA.test(`${url.pathname}${url.search}`)) pedidosComEstrutura.push(pedido.url());
  });

  await entrar(page, 'Efetivo', ROTA);
  test.skip(!(await flagLigada(page)), 'ligue atlas_anatomia no banco de teste');

  // Abre no masculino, sem o aviso do feminino e sem pedir nada do outro corpo.
  const masculino = page.getByRole('radio', { name: 'Masculino (corpo inteiro)' });
  const feminino = page.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' });
  await expect(masculino).toBeChecked({ timeout: 30_000 });
  await expect(page.getByText(AVISO_FEMININO)).toHaveCount(0);
  await expect.poll(() => pedidos.some((p) => p.includes('esqueleto-leve.glb')), { timeout: 60_000 }).toBe(true);
  expect(pedidos.some((p) => p.includes('-fem.json') || p.includes('/fem-'))).toBe(false);

  // Troca pelo seletor: aviso fixo, anúncio, endereço com o corpo e os três sistemas iniciais.
  // `click`, não `check`: o rádio reflete o endereço, que muda pela navegação logo depois do clique.
  await feminino.click();
  await expect(page.getByText(AVISO_FEMININO)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Corpo feminino aberto: órgãos, mama, pelve e coluna.' })).toBeVisible();
  await expect(feminino).toBeChecked();
  expect(fragmento(page)).toBe('#c=f');
  await expect(page.getByRole('checkbox', { name: /Ossos e articulações/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Sistema genital/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Mamas/ })).toBeChecked();
  const placenta = page.getByRole('checkbox', { name: /Placenta e cordão/ });
  await expect(placenta).not.toBeChecked();
  await expect(placenta).toHaveAccessibleDescription(/ficam ao lado do corpo, não dentro do útero/);
  await expect(page.getByRole('checkbox', { name: /Ossos e cartilagens|Músculos/ })).toHaveCount(0);
  for (const arquivo of ['indice-fem.json', 'termos-pt-fem.json']) {
    expect(pedidos.some((p) => new RegExp(`/${arquivo.replace('.', '\\.')}\\?v=[0-9a-f]{16}$`).test(p)), arquivo).toBe(true);
  }
  await expect
    .poll(() => new Set(pedidos.filter((p) => /\/fem-(?:esqueleto|reprodutor|mama)-leve\.glb\?v=[0-9a-f]{16}$/.test(p))).size, { timeout: 60_000 })
    .toBe(3);
  await expect(page.getByText('Baixando…')).toHaveCount(0, { timeout: 90_000 });
  const modelo = page.getByRole('img', { name: /Modelo 3D do corpo humano/ });
  await page.waitForTimeout(1500);
  const captura = await modelo.screenshot({ path: info.outputPath('atlas-feminino.png') });
  expect(captura.length, 'o canvas deveria ter o corpo feminino desenhado').toBeGreaterThan(MINIMO_CAPTURA_COM_MODELO);

  // Busca sem acento por uma estrutura do sistema genital: identificador UBERON no endereço.
  const busca = page.getByRole('combobox', { name: 'Buscar estrutura' });
  await expect(busca).toHaveAttribute('placeholder', 'Ex.: útero, ovário, mama');
  await busca.fill('utero');
  await page.getByRole('option', { name: /^Útero/ }).first().click();
  const ficha = page.locator('.atlas__ficha');
  await expect(ficha.getByRole('heading', { level: 3, name: 'Útero' })).toBeFocused();
  await expect(ficha.locator('.atlas__texto p').nth(0)).toContainText(/útero/i);
  await expect(ficha.getByRole('link', { name: /«Útero»/ })).toHaveAttribute('href', /^https:\/\/pt\.wikipedia\.org\/w\/index\.php\?oldid=\d+$/);
  expect(fragmento(page)).toBe('#c=f&e=UBERON0000995&s=esqueleto,reprodutor,mama');
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('atlas-feminino-utero.png') });

  // Trilha "Parte de": o grupo que contém o útero; isolado, o modelo mostra só o sistema genital.
  await ficha.getByRole('button', { name: 'Genitália interna feminina' }).click();
  await expect(ficha.getByRole('heading', { level: 3, name: 'Genitália interna feminina' })).toBeFocused();
  expect(fragmento(page)).toBe('#c=f&e=UBERON0000474&s=esqueleto,reprodutor,mama');
  await ficha.getByRole('button', { name: 'Isolar' }).click();
  await expect(page.getByText(/Mostrando só:/)).toContainText('Genitália interna feminina');
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('atlas-feminino-genital-isolado.png') });

  // Toque no modelo: com o grupo isolado e enquadrado, algum ponto do palco acerta uma estrutura
  // dele, e a ficha passa a ser a dela (identificador FMA ou UBERON, sempre no corpo feminino).
  await modelo.scrollIntoViewIfNeeded();
  const caixa = await modelo.boundingBox();
  if (!caixa) throw new Error('o palco do modelo deveria estar na tela');
  let tocou = false;
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.42], [0.5, 0.58], [0.42, 0.5], [0.58, 0.5], [0.45, 0.45], [0.55, 0.55]] as const) {
    await page.mouse.click(caixa.x + caixa.width * fx, caixa.y + caixa.height * fy);
    await page.waitForTimeout(400);
    if (!fragmento(page).includes('e=UBERON0000474')) {
      tocou = true;
      break;
    }
  }
  expect(tocou, 'um toque no modelo isolado deveria abrir a ficha de uma estrutura').toBe(true);
  expect(fragmento(page)).toMatch(/^#c=f&e=(?:FMA\d{1,7}|UBERON\d{7})&s=esqueleto,reprodutor,mama$/);
  await expect(ficha.getByRole('heading', { level: 3 })).toBeVisible();
  await page.getByRole('button', { name: 'Mostrar tudo' }).first().click();
  await expect(page.getByText(/Mostrando só:/)).toHaveCount(0);

  // Aviso de erro numa estrutura de identificador UBERON: vai com o corpo. Num banco em que o aviso
  // já existe (segunda rodada no mesmo dia) a resposta é 429; os dois caminhos são válidos.
  await busca.fill('utero');
  await page.getByRole('option', { name: /^Útero/ }).first().click();
  await expect(ficha.getByRole('heading', { level: 3, name: 'Útero' })).toBeFocused();
  await ficha.getByRole('button', { name: 'Apontar erro' }).click();
  const apontar = page.getByRole('dialog', { name: 'Apontar erro' });
  await apontar.getByRole('radio', { name: 'Texto descritivo' }).check();
  await apontar.getByRole('textbox', { name: /O que está errado/ }).fill(`Conferência automática do corpo feminino (${info.project.name}).`);
  const [aviso] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/v1/atlas/apontamentos')),
    apontar.getByRole('button', { name: 'Enviar aviso' }).click(),
  ]);
  expect([201, 429]).toContain(aviso.status());
  expect(JSON.parse(aviso.request().postData() ?? '{}')).toMatchObject({ estrutura: 'UBERON0000995', corpo: 'f', tipo: 'texto' });
  if (aviso.status() === 201) {
    await expect(apontar).toHaveCount(0);
    await expect(page.getByText('Aviso registrado. Obrigado por ajudar na revisão.')).toBeVisible();
  } else {
    await apontar.getByRole('button', { name: 'Cancelar' }).click();
    await expect(apontar).toHaveCount(0);
  }

  // Créditos do corpo feminino: a fonte como texto, a licença por link seguro (allowlist).
  await page.getByRole('button', { name: 'Créditos e licenças' }).click();
  const creditos = page.getByRole('dialog', { name: 'Créditos e licenças' });
  await expect(creditos.getByText(/HuBMAP Human Reference Atlas/).first()).toBeVisible();
  await expect(creditos.getByText(/Visible Human Female/).first()).toBeVisible();
  await expect(creditos.getByText(/BodyParts3D/)).toHaveCount(0);
  await expect(creditos.getByRole('link', { name: /CC BY 4\.0/ })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
  await page.keyboard.press('Escape');
  await expect(creditos).toHaveCount(0);

  await semRolagemHorizontal(page);
  expect(await auditarNoTopo(page)).toEqual([]);

  // Volta ao masculino pelo seletor (ADR-0032): o que estava selecionado acompanha. Os ossos seguem
  // ligados e o sistema genital liga "urinário e genital"; as mamas não têm correspondente e o útero
  // não existe no masculino: os dois fatos são ditos, sem o aviso de endereço quebrado.
  await masculino.click();
  await expect(page.getByText(AVISO_FEMININO)).toHaveCount(0);
  await expect(masculino).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked({ timeout: 30_000 });
  await expect(page.getByRole('checkbox', { name: /Sistemas urinário e genital/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Músculos/ })).not.toBeChecked();
  expect(fragmento(page)).toBe('#s=esqueleto,urogenital');
  await expect(
    page.getByText('Sem correspondente no corpo masculino: Mamas. A estrutura que estava aberta (Útero) não existe no corpo masculino.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/aponta para uma estrutura que não está no atlas/)).toHaveCount(0);
  await expect(page.locator('.atlas__ficha')).toHaveCount(0);

  // Estrutura que existe nos dois corpos (o fêmur esquerdo) continua aberta na troca: no feminino
  // ela fica em "Joelhos", que liga junto; as mamas, ligadas na última vez no feminino, voltam.
  await busca.fill('femur');
  await page.getByRole('option', { name: /Fêmur \(lado esquerdo\)/ }).first().click();
  await expect(page.locator('.atlas__ficha').getByRole('heading', { level: 3, name: 'Fêmur' })).toBeFocused();
  expect(fragmento(page)).toBe('#e=FMA24475&s=esqueleto,urogenital');
  await feminino.click();
  await expect(page.getByText(AVISO_FEMININO)).toBeVisible({ timeout: 30_000 });
  await expect(feminino).toBeChecked();
  await expect(page.locator('.atlas__ficha').getByRole('heading', { level: 3, name: 'Fêmur' })).toBeVisible({ timeout: 30_000 });
  expect(fragmento(page)).toBe('#c=f&e=FMA24475&s=esqueleto,reprodutor,mama,urinario,joelho');
  await expect(page.getByRole('checkbox', { name: /Joelhos/ })).toBeChecked();
  await expect(page.getByText(/Sem correspondente|A estrutura que estava aberta/)).toHaveCount(0);
  await expect(page.getByText('Baixando…')).toHaveCount(0, { timeout: 90_000 });

  // Uso: a troca de corpo só diz o corpo de destino, e nada do atlas leva estrutura nem termo buscado.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => uso.filter((e) => e.acao === 'atlas_corpo_trocar').length, { timeout: 30_000 }).toBe(3);
  expect(uso.filter((e) => e.acao === 'atlas_corpo_trocar').map((e) => e.detalhes)).toEqual([{ corpo: 'f' }, { corpo: 'm' }, { corpo: 'f' }]);
  const doAtlas = uso.filter((e) => e.acao.startsWith('atlas_'));
  expect(doAtlas.every((e) => e.detalhes?.corpo === 'm' || e.detalhes?.corpo === 'f')).toBe(true);
  expect(doAtlas.some((e) => e.acao === 'atlas_estrutura_ver' && e.detalhes?.corpo === 'f' && e.detalhes.sistema === 'reprodutor')).toBe(true);
  expect(JSON.stringify(doAtlas)).not.toMatch(/FMA|UBERON|utero|útero|femur|fêmur/i);
  expect(pedidosComEstrutura).toEqual([]);
  expect(usoRecusado).toEqual([]);
  expect(errosDePagina).toEqual([]);
  expect(violacoes).toEqual([]);
});

test('flag ligada: endereço com o corpo feminino reabre no mesmo ponto e não confia em corpo desconhecido', async ({ page }) => {
  // Três cargas completas do atlas (ir, recarregar duas vezes): o prazo padrão de 30 s fica justo num host carregado.
  test.setTimeout(90_000);
  const violacoes = await vigiarCsp(page);
  const pedidos = vigiarAtivos(page);
  await entrar(page, 'Efetivo', '/area');
  test.skip(!(await flagLigada(page)), 'ligue atlas_anatomia no banco de teste');

  await page.goto(`${ROTA}#c=f&e=UBERON0000995&s=reprodutor`);
  const ficha = page.locator('.atlas__ficha');
  await expect(ficha.getByRole('heading', { level: 3, name: 'Útero' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' })).toBeChecked();
  await expect(page.getByText(AVISO_FEMININO)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Sistema genital/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Ossos e articulações/ })).not.toBeChecked();
  await expect.poll(() => pedidos.some((p) => p.includes('/fem-reprodutor-leve.glb')), { timeout: 60_000 }).toBe(true);
  // O endereço manda no que é carregado: nada do masculino, nem os outros sistemas do feminino.
  expect(pedidos.some((p) => /\/(?:indice|termos-pt)\.json/.test(p) || p.includes('/esqueleto-') || p.includes('/fem-esqueleto-'))).toBe(false);

  // Identificador UBERON não existe no masculino: o endereço não é confiado e a página avisa.
  await page.goto(`${ROTA}#e=UBERON0000995&s=reprodutor`);
  await page.reload();
  await expect(page.getByText(/aponta para uma estrutura que não está no atlas/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('radio', { name: 'Masculino (corpo inteiro)' })).toBeChecked();

  // Corpo desconhecido no endereço cai no masculino.
  await page.goto(`${ROTA}#c=x`);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Masculino (corpo inteiro)' })).toBeChecked({ timeout: 30_000 });
  await expect(page.getByText(AVISO_FEMININO)).toHaveCount(0);
  expect(violacoes).toEqual([]);
});
