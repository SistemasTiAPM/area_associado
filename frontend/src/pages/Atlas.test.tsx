import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _reiniciarAnalytics, enviarFila } from '../lib/analytics';
import { BASE_ATLAS, fabricarAtivos, responderAtivo } from '../test/atlas';
import { fabricarSessao, montarApp } from '../test/utilidades';

/**
 * A cena 3D é simulada: o jsdom não tem WebGL, e o que esta tela precisa provar é o que ela
 * pede à cena e o que mostra ao associado. O desenho de verdade é conferido no e2e.
 */
interface OpcoesFalsas {
  recipiente: HTMLElement;
  rotulo: string;
  aoSelecionar: (id: string | null) => void;
  aoPerderContexto: () => void;
  aoPrimeiroQuadro: () => void;
}

interface CenaFalsa {
  opcoes: OpcoesFalsas;
  sistemas: Set<string>;
  visivel: (id: string) => boolean;
  selecionada: string | null;
  enquadres: { id: string | undefined; deFrente: boolean }[];
  giros: number[];
  destruida: boolean;
}

const simulacao = vi.hoisted(() => ({
  suporte: '2' as '2' | '1' | 'ausente',
  recusarContexto: false,
  fluidez: { qps: null as number | null, ms: 0 },
  cenas: [] as CenaFalsa[],
  estruturas: {
    arterias: ['FMA3736', 'FMA3860'],
    esqueleto: ['FMA24475', 'FMA24474'],
  } as Record<string, string[]>,
}));

vi.mock('../atlas/cena', () => {
  class CenaAtlas implements CenaFalsa {
    opcoes: OpcoesFalsas;
    sistemas = new Set<string>();
    visivel: (id: string) => boolean = () => true;
    selecionada: string | null = null;
    enquadres: { id: string | undefined; deFrente: boolean }[] = [];
    giros: number[] = [];
    destruida = false;
    private readonly canvas: HTMLCanvasElement;
    private avisouQuadro = false;

    constructor(opcoes: OpcoesFalsas) {
      if (simulacao.recusarContexto) throw new Error('contexto recusado');
      this.opcoes = opcoes;
      this.canvas = document.createElement('canvas');
      this.canvas.setAttribute('role', 'img');
      this.canvas.setAttribute('aria-label', opcoes.rotulo);
      opcoes.recipiente.appendChild(this.canvas);
      simulacao.cenas.push(this);
    }

    async adicionarSistema(sistema: string): Promise<void> {
      this.sistemas.add(sistema);
      if (!this.avisouQuadro) {
        this.avisouQuadro = true;
        this.opcoes.aoPrimeiroQuadro();
      }
    }

    removerSistema(sistema: string): void {
      this.sistemas.delete(sistema);
    }

    temSistema(sistema: string): boolean {
      return this.sistemas.has(sistema);
    }

    temEstrutura(id: string): boolean {
      return [...this.sistemas].some((sistema) => simulacao.estruturas[sistema]?.includes(id));
    }

    aplicarVisibilidade(visivel: (id: string) => boolean): void {
      this.visivel = visivel;
    }

    selecionar(id: string | null): void {
      this.selecionada = id;
    }

    enquadrar(id?: string, deFrente = false): void {
      this.enquadres.push({ id, deFrente });
    }

    girar(graus: number): void {
      this.giros.push(graus);
    }

    aproximar(): void {}

    redimensionar(): void {}

    triangulos(): number {
      return this.sistemas.size * 1200;
    }

    fluidez(): { qps: number | null; ms: number } {
      return simulacao.fluidez;
    }

    destruir(): void {
      this.destruida = true;
      this.canvas.remove();
    }
  }
  return { CenaAtlas, suporteWebgl: () => simulacao.suporte };
});

const ROTA = '/atlas';
const SESSAO = () => fabricarSessao({ flags: { atlas_anatomia: true } });

type Ativos = Awaited<ReturnType<typeof fabricarAtivos>>;
type Chamadas = { url: string; init: RequestInit | undefined }[];

async function abrirAtlas(ativos?: Ativos, interceptar?: (url: string) => Response | undefined) {
  const usados = ativos ?? (await fabricarAtivos());
  const app = montarApp(ROTA, SESSAO(), (url) => interceptar?.(url) ?? responderAtivo(usados.arquivos, url));
  return { ...app, ativos: usados };
}

const cenaAtual = (): CenaFalsa => {
  const cena = simulacao.cenas.at(-1);
  if (!cena) throw new Error('a tela não criou a cena');
  return cena;
};

const pedidosDe = (chamadas: Chamadas, arquivo: string) =>
  chamadas.filter((c) => c.url.startsWith(`${BASE_ATLAS}${arquivo}`));

const eventosDeUso = (chamadas: Chamadas) =>
  chamadas
    .filter((c) => c.url === '/api/v1/uso')
    .flatMap((c) => (JSON.parse(String(c.init?.body)) as { eventos: { acao: string; detalhes?: unknown }[] }).eventos);

async function esperarSistema(sistema: string) {
  await waitFor(() => expect(cenaAtual().sistemas.has(sistema)).toBe(true));
}

async function buscarEEscolher(usuario: ReturnType<typeof userEvent.setup>, texto: string, opcao: string | RegExp) {
  await usuario.type(screen.getByRole('combobox', { name: 'Buscar estrutura' }), texto);
  await usuario.click(await screen.findByRole('option', { name: opcao }));
}

/** O shell tem a própria região de alerta (toasts): o alerta da tela é achado pelo texto. */
async function alertaCom(texto: string | RegExp): Promise<HTMLElement> {
  const alerta = (await screen.findByText(texto)).closest<HTMLElement>('[role="alert"]');
  if (!alerta) throw new Error('texto fora de uma região de alerta');
  return alerta;
}

const ficha = () => {
  const titulo = screen.getByRole('heading', { level: 2, name: 'Estrutura selecionada' });
  const secao = titulo.closest('section');
  if (!secao) throw new Error('ficha sem seção');
  return within(secao);
};

describe('Atlas de anatomia (ADR-0028; prova de conceito)', () => {
  beforeEach(() => {
    _reiniciarAnalytics();
    simulacao.suporte = '2';
    simulacao.recusarContexto = false;
    simulacao.fluidez = { qps: null, ms: 0 };
    simulacao.cenas.length = 0;
  });

  it('flag desligada: rota vira "Página não encontrada" e nada do atlas é baixado (regra 19)', async () => {
    const ativos = await fabricarAtivos();
    const { chamadas } = montarApp(ROTA, fabricarSessao(), (url) => responderAtivo(ativos.arquivos, url));
    expect(await screen.findByRole('heading', { level: 1, name: 'Página não encontrada' })).toBeInTheDocument();
    expect(chamadas.some((c) => c.url.startsWith(BASE_ATLAS))).toBe(false);
    expect(simulacao.cenas).toHaveLength(0);
  });

  it('flag ligada: a rota abre por URL, mas não entra nos menus durante a prova de conceito', async () => {
    await abrirAtlas();
    expect(await screen.findByRole('heading', { level: 1, name: 'Atlas de anatomia' })).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: 'Menu principal' });
    expect(within(menu).queryByRole('link', { name: /Atlas/ })).toBeNull();
    expect(screen.queryAllByRole('link', { name: /Atlas de anatomia/ })).toHaveLength(0);
  });

  it('carregando: anuncia o estado enquanto o manifesto não chega', async () => {
    montarApp(ROTA, SESSAO(), (url) => (url.startsWith(BASE_ATLAS) ? (new Promise(() => {}) as never) : undefined));
    expect((await screen.findByText('Carregando o atlas…')).closest('[role="status"]')).toHaveAttribute('aria-busy', 'true');
    expect(simulacao.cenas).toHaveLength(0);
  });

  it('sucesso: baixa só o sistema inicial, com a versão na URL, e avisa que é prévia', async () => {
    const { chamadas, ativos } = await abrirAtlas();
    await esperarSistema('esqueleto');
    const malha = ativos.manifesto.sistemas[1]?.arquivos.leve;
    expect(pedidosDe(chamadas, 'esqueleto-leve.glb').map((c) => c.url)).toEqual([
      `${BASE_ATLAS}esqueleto-leve.glb?v=${malha?.sha}`,
    ]);
    expect(pedidosDe(chamadas, 'arterias-')).toHaveLength(0);
    expect(pedidosDe(chamadas, 'esqueleto-detalhado.glb')).toHaveLength(0);
    for (const pedido of chamadas.filter((c) => c.url.startsWith(BASE_ATLAS))) {
      expect(pedido.init).toMatchObject({ credentials: 'omit', redirect: 'error' });
    }
    expect(screen.getByText(/Prévia em teste\./)).toHaveTextContent('Os nomes em português estão em revisão');
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Artérias/ })).not.toBeChecked();
    expect(screen.getByRole('img', { name: /Modelo 3D do corpo humano/ })).toBeInTheDocument();
    await waitFor(() => expect(cenaAtual().enquadres).toContainEqual({ id: undefined, deFrente: true }));
    expect(document.body.textContent).not.toMatch(/em breve|!/i);
  });

  it('busca sem acento: escolhe a estrutura, mostra a ficha e enquadra no modelo', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await usuario.type(screen.getByRole('combobox', { name: 'Buscar estrutura' }), 'femur');
    expect(await screen.findByRole('option', { name: /Fêmur \(lado direito\)/ })).toBeInTheDocument();
    await usuario.click(screen.getByRole('option', { name: /Fêmur \(lado esquerdo\)/ }));

    const dados = ficha();
    expect(dados.getByRole('heading', { level: 3, name: 'Fêmur' })).toBeInTheDocument();
    expect(dados.getByText('Os femoris')).toHaveAttribute('lang', 'la');
    expect(dados.getByText('Left femur')).toHaveAttribute('lang', 'en');
    expect(dados.getByText('Esquerdo')).toBeInTheDocument();
    expect(dados.getByText(/por correspondência do nome; tradução em revisão/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Buscar estrutura' })).toHaveValue('');
    await waitFor(() => expect(cenaAtual().selecionada).toBe('FMA24475'));
    expect(cenaAtual().enquadres.at(-1)).toEqual({ id: 'FMA24475', deFrente: false });
  });

  it('estrutura de sistema desligado: liga o sistema, baixa e enquadra quando a malha chega', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'aorta', /Aorta ascendente/);

    expect(screen.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
    await esperarSistema('arterias');
    expect(pedidosDe(chamadas, 'arterias-leve.glb')).toHaveLength(1);
    await waitFor(() => expect(cenaAtual().enquadres.at(-1)).toEqual({ id: 'FMA3736', deFrente: false }));
    expect(ficha().getByText(/Terminologia anatômica \(TA2\), tradução em revisão/)).toBeInTheDocument();
  });

  it('estrutura sem nome em português: título em inglês e a origem dita com franqueza', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'diagonal', /Diagonal branch/);
    const dados = ficha();
    expect(dados.getByRole('heading', { level: 3 })).toHaveTextContent('Diagonal branch of anterior descending branch');
    expect(dados.getByText(/Ainda sem nome próprio em português.*Ramos da artéria coronária esquerda/)).toBeInTheDocument();
    expect(dados.queryByText('Latim')).toBeNull();
  });

  it('toque no modelo: a seleção vinda da cena abre a ficha', async () => {
    await abrirAtlas();
    await esperarSistema('esqueleto');
    act(() => cenaAtual().opcoes.aoSelecionar('FMA24474'));
    expect(ficha().getByRole('heading', { level: 3, name: 'Fêmur' })).toBeInTheDocument();
    expect(ficha().getByText('Direito')).toBeInTheDocument();
    act(() => cenaAtual().opcoes.aoSelecionar(null));
    expect(ficha().getByText(/Toque numa estrutura do modelo/)).toBeInTheDocument();
  });

  it('isolar, mostrar tudo e ocultar mudam o que a cena desenha', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);

    await usuario.click(ficha().getByRole('button', { name: 'Isolar' }));
    expect(screen.getByText(/Mostrando só:/)).toHaveTextContent('Fêmur (lado esquerdo)');
    await waitFor(() => expect(cenaAtual().visivel('FMA24474')).toBe(false));
    expect(cenaAtual().visivel('FMA24475')).toBe(true);

    await usuario.click(ficha().getByRole('button', { name: 'Mostrar tudo' }));
    await waitFor(() => expect(cenaAtual().visivel('FMA24474')).toBe(true));
    expect(screen.queryByText(/Mostrando só:/)).toBeNull();

    await usuario.click(ficha().getByRole('button', { name: 'Ocultar' }));
    expect(ficha().getByText(/1 estrutura oculta\./)).toBeInTheDocument();
    await waitFor(() => expect(cenaAtual().visivel('FMA24475')).toBe(false));
    expect(cenaAtual().selecionada).toBeNull();
    // Estrutura de sistema desligado nunca é desenhada, mesmo sem estar oculta.
    expect(cenaAtual().visivel('FMA3736')).toBe(false);
    // Identificador que não está no índice (arquivo adulterado) não aparece.
    expect(cenaAtual().visivel('FMA0')).toBe(false);
  });

  it('desligar o sistema tira a malha da cena e limpa a seleção daquele sistema', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ }));
    await waitFor(() => expect(cenaAtual().sistemas.has('esqueleto')).toBe(false));
    expect(ficha().queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('lista por sistema: mesmo conteúdo do modelo, pelo teclado', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    const abrir = screen.getByRole('button', { name: 'Ver as estruturas de Ossos e cartilagens' });
    expect(abrir).toHaveAttribute('aria-expanded', 'false');
    abrir.focus();
    await usuario.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Fechar a lista de Ossos e cartilagens' })).toHaveAttribute('aria-expanded', 'true');
    const item = screen.getByRole('button', { name: 'Fêmur (lado direito)' });
    await usuario.click(item);
    expect(item).toHaveAttribute('aria-current', 'true');
    expect(ficha().getByText('Direito')).toBeInTheDocument();
  });

  it('controles por botão giram o modelo sem depender de arrasto', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    const controles = within(screen.getByRole('group', { name: 'Controles do modelo' }));
    await usuario.click(controles.getByRole('button', { name: 'Girar à esquerda' }));
    await usuario.click(controles.getByRole('button', { name: 'Girar à direita' }));
    expect(cenaAtual().giros).toEqual([-30, 30]);
  });

  it('nível detalhado: troca o arquivo do sistema ligado', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await usuario.click(screen.getByRole('radio', { name: 'Detalhado' }));
    await waitFor(() => expect(pedidosDe(chamadas, 'esqueleto-detalhado.glb')).toHaveLength(1));
  });

  it('falha ao baixar um sistema: avisa na linha do sistema e deixa tentar de novo', async () => {
    const usuario = userEvent.setup();
    let tentativas = 0;
    await abrirAtlas(undefined, (url) => {
      if (!url.startsWith(`${BASE_ATLAS}esqueleto-leve.glb`)) return undefined;
      tentativas += 1;
      return tentativas === 1 ? new Response('', { status: 503 }) : undefined;
    });
    const alerta = await alertaCom(/Não foi possível baixar este sistema\./);
    await usuario.click(within(alerta).getByRole('button', { name: 'Tentar de novo' }));
    await esperarSistema('esqueleto');
    expect(tentativas).toBe(2);
    await waitFor(() => expect(screen.queryByText(/Não foi possível baixar este sistema/)).toBeNull());
  });

  it('sem WebGL: lista e busca funcionam, nenhum modelo é baixado e a medição registra o fato', async () => {
    simulacao.suporte = 'ausente';
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    expect(await screen.findByText(/não exibe o modelo 3D/)).toBeInTheDocument();
    expect(simulacao.cenas).toHaveLength(0);
    expect(screen.queryByRole('group', { name: 'Controles do modelo' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Detalhado' })).toBeNull();

    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    expect(ficha().getByText('Os femoris')).toBeInTheDocument();
    expect(ficha().queryByRole('button', { name: 'Isolar' })).toBeNull();
    expect(chamadas.some((c) => c.url.includes('.glb'))).toBe(false);

    enviarFila(true);
    const medicoes = eventosDeUso(chamadas).filter((e) => e.acao === 'atlas_medicao');
    expect(medicoes).toEqual([
      { acao: 'atlas_medicao', entidade: 'rota', entidade_id: '/area/atlas', detalhes: { classe: 'desktop', webgl: 'ausente' } },
    ]);
  });

  it('contexto recusado ou perdido: cai na lista sem o modelo', async () => {
    simulacao.recusarContexto = true;
    await abrirAtlas();
    expect(await screen.findByText(/não exibe o modelo 3D/)).toBeInTheDocument();

    simulacao.recusarContexto = false;
  });

  it('perda do contexto durante o uso: avisa e mantém a consulta por texto', async () => {
    await abrirAtlas();
    await esperarSistema('esqueleto');
    act(() => cenaAtual().opcoes.aoPerderContexto());
    expect(screen.getByText(/não exibe o modelo 3D/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Buscar estrutura' })).toBeInTheDocument();
  });

  it('medição: um evento por visita, só com números do aparelho', async () => {
    const usuario = userEvent.setup();
    const { chamadas, unmount } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    const cena = cenaAtual();
    simulacao.fluidez = { qps: 48, ms: 1200 };
    unmount();
    expect(cena.destruida).toBe(true);
    enviarFila(true);
    const medicoes = eventosDeUso(chamadas).filter((e) => e.acao === 'atlas_medicao');
    expect(medicoes).toHaveLength(1);
    expect(medicoes[0]).toMatchObject({
      entidade: 'rota',
      entidade_id: '/area/atlas',
      detalhes: { classe: 'desktop', webgl: '2', nivel: 'leve', sistemas: 1, mb_baixados: 1, triangulos_mil: 1, qps: 48 },
    });
    const detalhes = medicoes[0]?.detalhes as Record<string, unknown>;
    expect(typeof detalhes.ms_primeiro_quadro).toBe('number');
    // Catálogo do servidor: no máximo 8 chaves, todas tipadas; nada do que foi consultado.
    expect(Object.keys(detalhes).sort()).toEqual(
      ['classe', 'mb_baixados', 'ms_primeiro_quadro', 'nivel', 'qps', 'sistemas', 'triangulos_mil', 'webgl'],
    );
    expect(JSON.stringify(medicoes)).not.toMatch(/FMA|femur|Fêmur/i);
  });

  it('fechar a aba: a medição sai na hora, mesmo sem arrasto, e não se repete ao sair da rota', async () => {
    const { chamadas, unmount } = await abrirAtlas();
    await esperarSistema('esqueleto');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const enviadas = () => eventosDeUso(chamadas).filter((e) => e.acao === 'atlas_medicao');
    expect(enviadas()).toHaveLength(1);
    expect(enviadas()[0]).toMatchObject({ detalhes: { webgl: '2', nivel: 'leve', sistemas: 1 } });
    expect(chamadas.find((c) => c.url === '/api/v1/uso')?.init).toMatchObject({ keepalive: true });
    unmount();
    enviarFila(true);
    expect(enviadas()).toHaveLength(1);
  });

  it('saiu antes da primeira imagem: registra só a classe e o suporte', async () => {
    const ativos = await fabricarAtivos();
    const { chamadas } = await abrirAtlas(ativos, (url) =>
      url.includes('.glb') ? (new Promise(() => {}) as never) : undefined,
    );
    await screen.findByText('Baixando…');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(eventosDeUso(chamadas).filter((e) => e.acao === 'atlas_medicao')).toEqual([
      { acao: 'atlas_medicao', entidade: 'rota', entidade_id: '/area/atlas', detalhes: { classe: 'desktop', webgl: '2' } },
    ]);
  });

  it('erro: manifesto ausente mostra o que fazer e "Tentar novamente" recarrega', async () => {
    const usuario = userEvent.setup();
    let pedidos = 0;
    await abrirAtlas(undefined, (url) => {
      if (url !== `${BASE_ATLAS}manifesto.json`) return undefined;
      pedidos += 1;
      return pedidos === 1 ? new Response('', { status: 404 }) : undefined;
    });
    const alerta = await alertaCom('Não conseguimos abrir o atlas');
    expect(alerta).toHaveTextContent('O atlas ainda não está disponível neste ambiente.');
    await usuario.click(within(alerta).getByRole('button', { name: 'Tentar novamente' }));
    await esperarSistema('esqueleto');
    expect(pedidos).toBe(2);
  });

  it('erro: arquivo que não confere com o manifesto é recusado antes de qualquer uso', async () => {
    const ativos = await fabricarAtivos();
    const original = ativos.arquivos.get('indice.json');
    if (!original) throw new Error('fixture sem índice');
    const adulterado = original.slice();
    adulterado[adulterado.length - 2] = 0x20;
    ativos.arquivos.set('indice.json', adulterado);
    await abrirAtlas(ativos);
    expect(await alertaCom(/não conferem com a versão publicada/)).toHaveTextContent('Não conseguimos abrir o atlas');
    expect(simulacao.cenas).toHaveLength(0);
  });

  it('créditos e licenças: atribuição das malhas e a licença da tabela de nomes', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await usuario.click(screen.getByRole('button', { name: 'Créditos e licenças' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Créditos e licenças' }));
    expect(dialogo.getByText(/BodyParts3D, © The Database Center for Life Science/)).toBeInTheDocument();
    expect(dialogo.getByText(/Z-Anatomy \(tabela de termos TA2\) — CC BY-SA 4\.0/)).toBeInTheDocument();
    expect(dialogo.getByText('https://creativecommons.org/licenses/by-sa/4.0/')).toBeInTheDocument();
    // Endereços das licenças vão como texto: a allowlist de links externos não muda por esta tela.
    expect(dialogo.queryAllByRole('link')).toHaveLength(0);
  });
});
