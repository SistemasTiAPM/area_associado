import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { _reiniciarAnalytics, enviarFila } from '../lib/analytics';
import { BASE_ATLAS, fabricarAtivos, responderAtivo } from '../test/atlas';
import { fabricarSessao, montarApp, respostaJson } from '../test/utilidades';

/**
 * A cena 3D é simulada: o jsdom não tem WebGL, e o que esta tela precisa provar é o que ela
 * pede à cena e o que mostra ao associado. O desenho de verdade é conferido no e2e.
 */
interface OpcoesFalsas {
  recipiente: HTMLElement;
  rotulo: string;
  acabamento: 'fisico' | 'simples';
  movimento: () => boolean;
  aoSelecionar: (id: string | null) => void;
  aoPerderContexto: () => void;
  aoPrimeiroQuadro: () => void;
  aoMudarAcabamento: (acabamento: 'fisico' | 'simples') => void;
}

interface Enquadre {
  ids: string[] | undefined;
  deFrente: boolean;
  animar: boolean;
}

interface CenaFalsa {
  opcoes: OpcoesFalsas;
  acabamento: 'fisico' | 'simples';
  sistemas: Set<string>;
  visivel: (id: string) => boolean;
  destacadas: string[];
  raioX: boolean;
  enquadres: Enquadre[];
  giros: number[];
  destruida: boolean;
}

const simulacao = vi.hoisted(() => ({
  suporte: '2' as '2' | '1' | 'ausente',
  recusarContexto: false,
  fluidez: { qps: null as number | null, ms: 0, quadros: 0 },
  cenas: [] as CenaFalsa[],
  // Por sistema, dos dois corpos da fixture (o esqueleto existe nos dois).
  estruturas: {
    arterias: ['FMA3736', 'FMA3860'],
    esqueleto: ['FMA24475', 'FMA24474', 'FMA16202'],
    reprodutor: ['UBERON0000995', 'FMA7214'],
    placenta: ['UBERON0001987'],
  } as Record<string, string[]>,
}));

vi.mock('../atlas/cena', () => {
  class CenaAtlas implements CenaFalsa {
    opcoes: OpcoesFalsas;
    acabamento: 'fisico' | 'simples';
    sistemas = new Set<string>();
    visivel: (id: string) => boolean = () => true;
    destacadas: string[] = [];
    raioX = true;
    enquadres: Enquadre[] = [];
    giros: number[] = [];
    destruida = false;
    private readonly canvas: HTMLCanvasElement;
    private avisouQuadro = false;

    constructor(opcoes: OpcoesFalsas) {
      if (simulacao.recusarContexto) throw new Error('contexto recusado');
      this.opcoes = opcoes;
      this.acabamento = opcoes.acabamento;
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

    destacar(ids: ReadonlySet<string>, raioX: boolean): void {
      this.destacadas = [...ids].sort();
      this.raioX = raioX;
    }

    /** Como a cena real: só enquadra (e diz que enquadrou) o que já tem malha carregada. */
    enquadrar(ids?: Iterable<string>, opcoes: { deFrente?: boolean; animar?: boolean } = {}): boolean {
      const lista = ids === undefined ? undefined : [...ids].sort();
      if (lista !== undefined && !lista.some((id) => this.temEstrutura(id))) return false;
      this.enquadres.push({ ids: lista, deFrente: opcoes.deFrente ?? false, animar: opcoes.animar ?? false });
      return true;
    }

    girar(graus: number): void {
      this.giros.push(graus);
    }

    aproximar(): void {}

    redimensionar(): void {}

    triangulos(): number {
      return this.sistemas.size * 1200;
    }

    fluidez(): { qps: number | null; ms: number; quadros: number } {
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
type Interceptar = (url: string, init: RequestInit | undefined) => Response | undefined;

async function abrirAtlas(ativos?: Ativos, interceptar?: Interceptar, rota = ROTA) {
  const usados = ativos ?? (await fabricarAtivos());
  const app = montarApp(rota, SESSAO(), (url, init) => interceptar?.(url, init) ?? responderAtivo(usados.arquivos, url));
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

const eventosDoAtlas = (chamadas: Chamadas, acao: string) => {
  enviarFila(true);
  return eventosDeUso(chamadas).filter((e) => e.acao === acao);
};

/** No desktop o automático sobe sozinho: a tela só está assentada depois do arquivo detalhado. */
async function esperarDetalhado(chamadas: Chamadas, sistema: string) {
  await waitFor(() => expect(pedidosDe(chamadas, `${sistema}-detalhado.glb`)).toHaveLength(1));
}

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
  const titulo = screen.getByRole('heading', { level: 2, name: 'Ficha' });
  const secao = titulo.closest('section');
  if (!secao) throw new Error('ficha sem seção');
  return within(secao);
};

describe('Atlas de anatomia (ADR-0028, ADR-0029, ADR-0031)', () => {
  beforeEach(() => {
    _reiniciarAnalytics();
    simulacao.suporte = '2';
    simulacao.recusarContexto = false;
    simulacao.fluidez = { qps: null, ms: 0, quadros: 0 };
    simulacao.cenas.length = 0;
  });

  it('flag desligada: rota vira "Página não encontrada", some do menu e nada do atlas é baixado (regra 19)', async () => {
    const ativos = await fabricarAtivos();
    const { chamadas } = montarApp(ROTA, fabricarSessao(), (url) => responderAtivo(ativos.arquivos, url));
    expect(await screen.findByRole('heading', { level: 1, name: 'Página não encontrada' })).toBeInTheDocument();
    expect(screen.queryAllByRole('link', { name: /Atlas de anatomia/ })).toHaveLength(0);
    expect(chamadas.some((c) => c.url.startsWith(BASE_ATLAS))).toBe(false);
    expect(simulacao.cenas).toHaveLength(0);
  });

  it('flag ligada: entra no menu lateral, depois de "Notícias e ciência"', async () => {
    await abrirAtlas();
    expect(await screen.findByRole('heading', { level: 1, name: 'Atlas de anatomia' })).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: 'Menu principal' });
    const itens = within(menu)
      .getAllByRole('link')
      .map((link) => link.textContent?.trim());
    expect(itens.indexOf('Atlas de anatomia')).toBe(itens.indexOf('Notícias e ciência') + 1);
  });

  it('carregando: anuncia o estado enquanto o manifesto não chega', async () => {
    montarApp(ROTA, SESSAO(), (url) => (url.startsWith(BASE_ATLAS) ? (new Promise(() => {}) as never) : undefined));
    expect((await screen.findByText('Carregando o atlas…')).closest('[role="status"]')).toHaveAttribute('aria-busy', 'true');
    expect(simulacao.cenas).toHaveLength(0);
  });

  it('sucesso: abre o sistema inicial no nível leve e sobe sozinho para o detalhado', async () => {
    const { chamadas, ativos } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    const esqueleto = ativos.corpo.sistemas[1]?.arquivos;
    expect(chamadas.filter((c) => c.url.includes('.glb')).map((c) => c.url)).toEqual([
      `${BASE_ATLAS}esqueleto-leve.glb?v=${esqueleto?.leve.sha}`,
      `${BASE_ATLAS}esqueleto-detalhado.glb?v=${esqueleto?.detalhado.sha}`,
    ]);
    expect(pedidosDe(chamadas, 'descricoes-pt.json')).toHaveLength(1);
    for (const pedido of chamadas.filter((c) => c.url.startsWith(BASE_ATLAS))) {
      expect(pedido.init).toMatchObject({ credentials: 'omit', redirect: 'error' });
    }
    expect(screen.getByText('Conteúdo para estudo. Não orienta conduta. Nomes e textos em revisão.')).toBeInTheDocument();
    expect(screen.queryByText(/Prévia em teste|Medição da prévia/)).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Artérias/ })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Automático' })).toBeChecked();
    // Manifesto com um corpo só: não há o que escolher, o seletor não aparece.
    expect(screen.queryByRole('group', { name: 'Corpo' })).toBeNull();
    expect(screen.getByRole('img', { name: /Modelo 3D do corpo humano/ })).toBeInTheDocument();
    expect(cenaAtual().opcoes.acabamento).toBe('fisico');
    await waitFor(() => expect(cenaAtual().enquadres).toContainEqual({ ids: undefined, deFrente: true, animar: false }));
    // A troca de nível não reenquadra: a câmera fica onde o associado a deixou.
    expect(cenaAtual().enquadres).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/em breve|!/i);
  });

  it('busca sem acento: abre a ficha com nomes, onde fica, o texto e a fonte, e voa até a estrutura', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await usuario.type(screen.getByRole('combobox', { name: 'Buscar estrutura' }), 'femur');
    expect(await screen.findByRole('option', { name: /Fêmur \(lado direito\)/ })).toBeInTheDocument();
    await usuario.click(screen.getByRole('option', { name: /Fêmur \(lado esquerdo\)/ }));

    const dados = ficha();
    const titulo = dados.getByRole('heading', { level: 3, name: 'Fêmur' });
    await waitFor(() => expect(titulo).toHaveFocus());
    expect(dados.getByText('Os femoris')).toHaveAttribute('lang', 'la');
    expect(dados.getByText('Left femur')).toHaveAttribute('lang', 'en');
    expect(dados.getByText('Esquerdo')).toBeInTheDocument();
    expect(dados.getByText('Osso da coxa')).toBeInTheDocument();
    expect(dados.getByText(/por correspondência do nome; tradução em revisão/)).toBeInTheDocument();
    // "Parte de" do mais amplo ao mais próximo; o conceito sem nome em português sai marcado como inglês.
    expect(dados.getAllByRole('button', { name: /Membro inferior|Left free lower limb/ }).map((b) => b.textContent)).toEqual([
      'Membro inferior',
      'Left free lower limb',
    ]);
    expect(dados.getByRole('button', { name: 'Left free lower limb' })).toHaveAttribute('lang', 'en');
    expect(dados.getAllByRole('button', { name: /^Osso/ }).map((b) => b.textContent)).toEqual(['Osso', 'Osso longo']);

    expect(await dados.findByText('O fêmur é o osso mais longo do corpo humano.')).toBeInTheDocument();
    expect(dados.getByText('Articula-se com o quadril e com o joelho.')).toBeInTheDocument();
    const artigo = dados.getByRole('link', { name: /«Fêmur»/ });
    expect(artigo).toHaveAttribute('href', 'https://pt.wikipedia.org/w/index.php?oldid=60000001');
    expect(artigo).toHaveAttribute('rel', 'noopener noreferrer');
    expect(dados.getByRole('link', { name: /CC BY-SA 4\.0/ })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
    expect(dados.getByRole('link', { name: /autores/ })).toHaveAttribute(
      'href',
      'https://pt.wikipedia.org/w/index.php?curid=4321&action=history',
    );
    expect(dados.queryByText(/Tradução automática/)).toBeNull();

    expect(screen.getByRole('combobox', { name: 'Buscar estrutura' })).toHaveValue('');
    await waitFor(() => expect(cenaAtual().destacadas).toEqual(['FMA24475']));
    expect(cenaAtual().raioX).toBe(true);
    expect(cenaAtual().enquadres.at(-1)).toEqual({ ids: ['FMA24475'], deFrente: false, animar: true });
  });

  it('estrutura de sistema desligado: liga o sistema, baixa e voa quando a malha chega', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'aorta asc', /Aorta ascendente/);

    expect(screen.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
    await esperarSistema('arterias');
    expect(pedidosDe(chamadas, 'arterias-leve.glb')).toHaveLength(1);
    await waitFor(() => expect(cenaAtual().enquadres.at(-1)).toEqual({ ids: ['FMA3736'], deFrente: false, animar: true }));
    const dados = ficha();
    expect(dados.getByText(/Terminologia anatômica \(TA2\), tradução em revisão/)).toBeInTheDocument();
    // Artigo só em inglês: o texto vem traduzido e a ficha diz isso, com o link para o original.
    expect(await dados.findByText('A aorta ascendente é a primeira porção da aorta.')).toBeInTheDocument();
    expect(dados.getByText(/Fonte: Wikipédia em inglês/)).toHaveTextContent('(trecho inicial)');
    expect(dados.getByText(/Fonte: Wikipédia em inglês/)).toHaveTextContent('Tradução automática do inglês, em revisão.');
    expect(dados.getByRole('link', { name: /«Ascending aorta»/ })).toHaveAttribute(
      'href',
      'https://en.wikipedia.org/w/index.php?oldid=1200000001',
    );
  });

  it('estrutura sem nome em português: título em inglês, origem dita com franqueza e texto do grupo identificado', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'diagonal', /Diagonal branch/);
    const dados = ficha();
    expect(dados.getByRole('heading', { level: 3 })).toHaveTextContent('Diagonal branch of anterior descending branch');
    expect(dados.getByRole('heading', { level: 3 })).toHaveAttribute('lang', 'en');
    expect(dados.getByText(/ainda sem nome próprio; o título está em inglês.*Ramos da artéria coronária esquerda/)).toBeInTheDocument();
    expect(dados.queryByText('Latim')).toBeNull();
    // A classe dela ("Branch of coronary artery") não tem nome em português: fica fora da ficha.
    expect(dados.queryByText('Tipo')).toBeNull();
    expect(dados.queryByRole('button', { name: /Branch of coronary artery/ })).toBeNull();
    expect(await dados.findByText(/O texto abaixo é sobre/)).toHaveTextContent('O texto abaixo é sobre Aorta, o grupo a que esta estrutura pertence.');
  });

  it('toque no modelo: abre a ficha sem mexer na câmera nem no foco; toque no vazio fecha', async () => {
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    const enquadres = cenaAtual().enquadres.length;
    act(() => cenaAtual().opcoes.aoSelecionar('FMA24474'));
    expect(ficha().getByRole('heading', { level: 3, name: 'Fêmur' })).not.toHaveFocus();
    expect(ficha().getByText('Direito')).toBeInTheDocument();
    expect(screen.getByText('Selecionado: Fêmur (lado direito).')).toHaveAttribute('role', 'status');
    await waitFor(() => expect(cenaAtual().destacadas).toEqual(['FMA24474']));
    expect(cenaAtual().enquadres).toHaveLength(enquadres);
    act(() => cenaAtual().opcoes.aoSelecionar(null));
    expect(ficha().getByText(/Toque numa estrutura do modelo/)).toBeInTheDocument();
    await waitFor(() => expect(cenaAtual().destacadas).toEqual([]));
  });

  it('navegação pela ficha: da estrutura à região, com todas as estruturas dela em destaque, e de volta', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(ficha().getByRole('button', { name: 'Membro inferior' }));

    const regiao = ficha();
    expect(regiao.getByRole('heading', { level: 3, name: 'Membro inferior' })).toHaveFocus();
    expect(regiao.getByText('Membrum inferius')).toHaveAttribute('lang', 'la');
    expect(regiao.getByText('2 estruturas')).toBeInTheDocument();
    expect(regiao.getByRole('heading', { level: 4, name: /Contém/ })).toHaveTextContent('Contém (2)');
    expect(regiao.getByText(/Ainda sem texto descritivo para este grupo/)).toBeInTheDocument();
    // Região não se oculta peça a peça: o que vale para ela é isolar e enquadrar.
    expect(regiao.queryByRole('button', { name: 'Ocultar' })).toBeNull();
    await waitFor(() => expect(cenaAtual().destacadas).toEqual(['FMA24474', 'FMA24475']));
    expect(cenaAtual().enquadres.at(-1)).toEqual({ ids: ['FMA24474', 'FMA24475'], deFrente: false, animar: true });

    await usuario.click(regiao.getByRole('button', { name: 'Isolar' }));
    expect(screen.getByText(/Mostrando só:/)).toHaveTextContent('Membro inferior');
    await usuario.click(ficha().getByRole('button', { name: 'Fêmur (lado direito)' }));
    expect(ficha().getByText('Direito')).toBeInTheDocument();
    // A estrutura escolhida faz parte do que está isolado: o "mostrando só" continua.
    expect(screen.getByText(/Mostrando só:/)).toHaveTextContent('Membro inferior');

    await usuario.click(ficha().getByRole('button', { name: 'Osso longo' }));
    expect(ficha().getByRole('heading', { level: 4, name: /Estruturas deste tipo/ })).toHaveTextContent('(2)');

    expect(eventosDoAtlas(chamadas, 'atlas_estrutura_ver').map((e) => e.detalhes)).toEqual([
      { sistema: 'esqueleto', origem: 'busca', corpo: 'm' },
      { sistema: 'conceito', origem: 'trilha', corpo: 'm' },
      { sistema: 'esqueleto', origem: 'trilha', corpo: 'm' },
      { sistema: 'conceito', origem: 'trilha', corpo: 'm' },
    ]);
  });

  it('região com estruturas em sistema desligado: avisa e liga os sistemas que faltam', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'aorta', /^Aorta\s*Região ou grupo/);
    expect(ficha().getByRole('heading', { level: 3, name: 'Aorta' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Artérias/ })).not.toBeChecked();
    const aviso = ficha().getByText(/Parte destas estruturas está em sistemas desligados \(Artérias\)/);
    await usuario.click(within(aviso).getByRole('button', { name: 'Ligar esses sistemas' }));
    expect(screen.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
    await esperarSistema('arterias');
    await waitFor(() => expect(cenaAtual().enquadres.at(-1)).toEqual({ ids: ['FMA3736'], deFrente: false, animar: true }));
    expect(ficha().queryByText(/sistemas desligados/)).toBeNull();
  });

  it('endereço com estrutura e sistemas: abre no mesmo ponto e conta como chegada por link', async () => {
    const { chamadas } = await abrirAtlas(undefined, undefined, `${ROTA}#e=FMA3736&s=arterias`);
    await esperarSistema('arterias');
    expect(ficha().getByRole('heading', { level: 3, name: 'Aorta ascendente' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).not.toBeChecked();
    expect(pedidosDe(chamadas, 'esqueleto-')).toHaveLength(0);
    await waitFor(() => expect(cenaAtual().enquadres.at(-1)).toEqual({ ids: ['FMA3736'], deFrente: false, animar: true }));
    expect(eventosDoAtlas(chamadas, 'atlas_estrutura_ver').map((e) => e.detalhes)).toEqual([
      { sistema: 'arterias', origem: 'link', corpo: 'm' },
    ]);
  });

  it('endereço com estrutura que não existe ou adulterado: avisa e segue com o padrão', async () => {
    const { chamadas } = await abrirAtlas(undefined, undefined, `${ROTA}#e=FMA999&s=inventado,../x`);
    expect(await screen.findByText(/aponta para uma estrutura que não está no atlas/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).not.toBeChecked();
    expect(chamadas.some((c) => c.url.includes('.glb'))).toBe(false);
    expect(eventosDoAtlas(chamadas, 'atlas_estrutura_ver')).toEqual([]);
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
    expect(cenaAtual().destacadas).toEqual([]);
    // Estrutura de sistema desligado nunca é desenhada, mesmo sem estar oculta.
    expect(cenaAtual().visivel('FMA3736')).toBe(false);
    // Identificador que não está no índice (arquivo adulterado) não aparece.
    expect(cenaAtual().visivel('FMA0')).toBe(false);
  });

  it('raio X: ligado por padrão; desligado, o resto do modelo volta a ficar opaco', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    const raioX = screen.getByRole('checkbox', { name: /Raio X/ });
    expect(raioX).toBeChecked();
    await usuario.click(raioX);
    await waitFor(() => expect(cenaAtual().raioX).toBe(false));
    expect(cenaAtual().destacadas).toEqual(['FMA24475']);
  });

  it('desligar o sistema tira a malha da cena, limpa a seleção daquele sistema e registra só o sistema', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ }));
    await waitFor(() => expect(cenaAtual().sistemas.has('esqueleto')).toBe(false));
    expect(ficha().queryByRole('heading', { level: 3 })).toBeNull();
    expect(eventosDoAtlas(chamadas, 'atlas_sistema_alternar').map((e) => e.detalhes)).toEqual([
      { sistema: 'esqueleto', estado: 'desligado', corpo: 'm' },
    ]);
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
    const lista = within(screen.getByRole('button', { name: 'Fechar a lista de Ossos e cartilagens' }).closest('li') as HTMLElement);
    const item = lista.getByRole('button', { name: 'Fêmur (lado direito)' });
    await usuario.click(item);
    expect(item).toHaveAttribute('aria-current', 'true');
    expect(ficha().getByText('Direito')).toBeInTheDocument();
    await usuario.click(ficha().getByRole('button', { name: 'Fechar a ficha' }));
    expect(ficha().queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('controles por botão giram o modelo sem depender de arrasto', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    const controles = within(screen.getByRole('group', { name: 'Controles do modelo' }));
    await usuario.click(controles.getByRole('button', { name: 'Girar à esquerda' }));
    await usuario.click(controles.getByRole('button', { name: 'Girar à direita' }));
    expect(cenaAtual().giros).toEqual([-30, 30]);
    await usuario.click(controles.getByRole('button', { name: 'Enquadrar tudo' }));
    expect(cenaAtual().enquadres.at(-1)).toEqual({ ids: undefined, deFrente: true, animar: true });
  });

  it('detalhe "Leve": o sistema volta ao arquivo leve e não sobe mais sozinho', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    await usuario.click(screen.getByRole('radio', { name: 'Leve' }));
    await waitFor(() => expect(pedidosDe(chamadas, 'esqueleto-leve.glb')).toHaveLength(2));
    await usuario.click(screen.getByRole('checkbox', { name: /Artérias/ }));
    await esperarSistema('arterias');
    await waitFor(() => expect(screen.queryByText('Baixando…')).toBeNull());
    expect(pedidosDe(chamadas, 'arterias-detalhado.glb')).toHaveLength(0);
    expect(pedidosDe(chamadas, 'esqueleto-detalhado.glb')).toHaveLength(1);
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

  it('falha só na melhora de nível: o sistema segue no leve, sem erro na tela e sem insistir', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas(undefined, (url) =>
      url.startsWith(`${BASE_ATLAS}esqueleto-detalhado.glb`) ? new Response('', { status: 503 }) : undefined,
    );
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    expect(screen.queryByText(/Não foi possível baixar este sistema/)).toBeNull();
    expect(pedidosDe(chamadas, 'esqueleto-detalhado.glb')).toHaveLength(1);
    expect(cenaAtual().sistemas.has('esqueleto')).toBe(true);
  });

  it('textos indisponíveis: o atlas abre do mesmo jeito e a ficha diz que o texto não veio', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas(undefined, (url) =>
      url.startsWith(`${BASE_ATLAS}descricoes-pt.json`) ? new Response('', { status: 503 }) : undefined,
    );
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    expect(await ficha().findByText(/O texto descritivo não pôde ser carregado agora/)).toBeInTheDocument();
    expect(ficha().getByText('Os femoris')).toBeInTheDocument();
    expect(ficha().queryAllByRole('link')).toHaveLength(0);
  });

  it('texto de terceiros entra como texto: marcação no arquivo não vira elemento', async () => {
    const usuario = userEvent.setup();
    const ativos = await fabricarAtivos({
      textoDoFemur: 'O fêmur <img src=x onerror=alert(1)> é um <script>alert(1)</script> osso.',
    });
    await abrirAtlas(ativos);
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    expect(await ficha().findByText('O fêmur <img src=x onerror=alert(1)> é um <script>alert(1)</script> osso.')).toBeInTheDocument();
    expect(document.querySelector('.atlas img, .atlas script')).toBeNull();
  });

  it('sem WebGL: lista, busca, ficha e texto funcionam, nenhum modelo é baixado e a medição registra o fato', async () => {
    simulacao.suporte = 'ausente';
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    expect(await screen.findByText(/não exibe o modelo 3D/)).toBeInTheDocument();
    expect(simulacao.cenas).toHaveLength(0);
    expect(screen.queryByRole('group', { name: 'Controles do modelo' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Detalhado' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Raio X/ })).toBeNull();

    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    expect(ficha().getByText('Os femoris')).toBeInTheDocument();
    expect(await ficha().findByText('O fêmur é o osso mais longo do corpo humano.')).toBeInTheDocument();
    expect(ficha().queryByRole('button', { name: 'Isolar' })).toBeNull();
    expect(ficha().getByRole('button', { name: 'Apontar erro' })).toBeInTheDocument();
    expect(chamadas.some((c) => c.url.includes('.glb'))).toBe(false);

    expect(eventosDoAtlas(chamadas, 'atlas_medicao')).toEqual([
      { acao: 'atlas_medicao', entidade: 'rota', entidade_id: '/area/atlas', detalhes: { classe: 'desktop', webgl: 'ausente', corpo: 'm' } },
    ]);
  });

  it('contexto recusado na criação: cai na lista sem o modelo', async () => {
    simulacao.recusarContexto = true;
    await abrirAtlas();
    expect(await screen.findByText(/não exibe o modelo 3D/)).toBeInTheDocument();

    simulacao.recusarContexto = false;
  });

  it('perda do contexto: reabre uma vez só no leve e com o material simples; na segunda, fica a consulta por texto', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    const primeira = cenaAtual();
    act(() => primeira.opcoes.aoPerderContexto());

    await waitFor(() => expect(simulacao.cenas).toHaveLength(2));
    expect(primeira.destruida).toBe(true);
    expect(cenaAtual().opcoes.acabamento).toBe('simples');
    await esperarSistema('esqueleto');
    expect(screen.getByText(/ficou sem memória de vídeo para o nível detalhado/)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('radio', { name: 'Detalhado' })).toBeDisabled();
    // A seleção sobrevive à troca de cena, e o arquivo detalhado não é pedido de novo.
    expect(ficha().getByRole('heading', { level: 3, name: 'Fêmur' })).toBeInTheDocument();
    await waitFor(() => expect(cenaAtual().destacadas).toEqual(['FMA24475']));
    await waitFor(() => expect(pedidosDe(chamadas, 'esqueleto-leve.glb')).toHaveLength(2));
    expect(pedidosDe(chamadas, 'esqueleto-detalhado.glb')).toHaveLength(1);
    expect(eventosDoAtlas(chamadas, 'atlas_medicao')).toEqual([]);

    act(() => cenaAtual().opcoes.aoPerderContexto());
    expect(screen.getByText(/não exibe o modelo 3D/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Buscar estrutura' })).toBeInTheDocument();
    const medicoes = eventosDoAtlas(chamadas, 'atlas_medicao');
    expect(medicoes).toHaveLength(1);
    expect(medicoes[0]).toMatchObject({ detalhes: { webgl: '2', perdas: 2, acabamento: 'simples', nivel: 'leve' } });
  });

  it('medição: sem mudança na cena, um evento por visita, só com números do aparelho', async () => {
    const usuario = userEvent.setup();
    const { chamadas, unmount } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await waitFor(() => expect(cenaAtual().enquadres.at(-1)?.ids).toEqual(['FMA24475']));
    const cena = cenaAtual();
    simulacao.fluidez = { qps: 48, ms: 1200, quadros: 58 };
    unmount();
    expect(cena.destruida).toBe(true);
    const medicoes = eventosDoAtlas(chamadas, 'atlas_medicao');
    expect(medicoes).toHaveLength(1);
    expect(medicoes[0]).toMatchObject({
      entidade: 'rota',
      entidade_id: '/area/atlas',
      detalhes: { classe: 'desktop', webgl: '2', nivel: 'detalhado', sistemas: 1, mb_baixados: 1, triangulos_mil: 1, qps: 48, acabamento: 'fisico' },
    });
    const detalhes = medicoes[0]?.detalhes as Record<string, unknown>;
    expect(typeof detalhes.ms_primeiro_quadro).toBe('number');
    // Catálogo do servidor: só chaves tipadas; nada do que foi consultado.
    expect(Object.keys(detalhes).sort()).toEqual(
      ['acabamento', 'classe', 'corpo', 'mb_baixados', 'ms_primeiro_quadro', 'nivel', 'qps', 'sistemas', 'triangulos_mil', 'webgl'],
    );
  });

  it('analytics: nenhuma ação do atlas leva a estrutura consultada nem o termo buscado', async () => {
    const usuario = userEvent.setup();
    const { chamadas, unmount } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(ficha().getByRole('button', { name: 'Membro inferior' }));
    await usuario.click(screen.getByRole('checkbox', { name: /Artérias/ }));
    unmount();
    enviarFila(true);
    const eventos = eventosDeUso(chamadas).filter((e) => e.acao.startsWith('atlas_'));
    expect(eventos.map((e) => e.acao)).toEqual(
      expect.arrayContaining(['atlas_buscar', 'atlas_estrutura_ver', 'atlas_sistema_alternar', 'atlas_medicao']),
    );
    expect(eventos.find((e) => e.acao === 'atlas_buscar')?.detalhes).toEqual({ resultados: 2, corpo: 'm' });
    for (const evento of eventos) expect(evento).toMatchObject({ entidade: 'rota', entidade_id: '/area/atlas' });
    expect(JSON.stringify(eventos)).not.toMatch(/FMA|femur|Fêmur|Membro/i);
  });

  it('busca que assenta sem escolha: registra só a contagem, uma vez', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await usuario.type(screen.getByRole('combobox', { name: 'Buscar estrutura' }), 'zzzz');
    await waitFor(() => expect(eventosDoAtlas(chamadas, 'atlas_buscar')).toHaveLength(1), { timeout: 3000 });
    expect(eventosDoAtlas(chamadas, 'atlas_buscar')[0]?.detalhes).toEqual({ resultados: 0, corpo: 'm' });
  });

  it('fechar a aba: a medição sai na hora, mesmo sem arrasto, e não se repete ao sair da rota', async () => {
    const { chamadas, unmount } = await abrirAtlas(undefined, (url) =>
      url.includes('-detalhado.glb') ? (new Promise(() => {}) as never) : undefined,
    );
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

  it('medição de saída: o que foi ligado depois da primeira medição também fica registrado, uma vez', async () => {
    const usuario = userEvent.setup();
    const { chamadas, unmount } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    const enviadas = () => {
      enviarFila(true);
      return eventosDeUso(chamadas).filter((e) => e.acao === 'atlas_medicao');
    };
    const ocultar = () =>
      act(() => {
        window.dispatchEvent(new Event('pagehide'));
      });

    // Primeira medição: 3 s de arrasto a 60 quadros/s, só com o esqueleto.
    simulacao.fluidez = { qps: 60, ms: 3000, quadros: 180 };
    ocultar();
    expect(enviadas()).toHaveLength(1);
    expect(enviadas()[0]).toMatchObject({ detalhes: { sistemas: 1, triangulos_mil: 1, qps: 60 } });

    // Nada mudou: ocultar de novo não repete.
    ocultar();
    expect(enviadas()).toHaveLength(1);

    // Liga as artérias e arrasta mais 4 s, agora a 25 quadros/s.
    await usuario.click(screen.getByRole('checkbox', { name: /Artérias/ }));
    await esperarSistema('arterias');
    simulacao.fluidez = { qps: 40, ms: 7000, quadros: 280 };
    ocultar();
    expect(enviadas()).toHaveLength(2);
    const segunda = enviadas()[1]?.detalhes as Record<string, unknown>;
    // A fluidez é a do trecho novo, não a média da visita; o resto segue o catálogo de sempre.
    expect(segunda).toMatchObject({ sistemas: 2, triangulos_mil: 2, qps: 25, webgl: '2' });
    expect(segunda.ms_primeiro_quadro).toBe((enviadas()[0]?.detalhes as Record<string, unknown>).ms_primeiro_quadro);
    expect(chamadas.filter((c) => c.url === '/api/v1/uso').at(-1)?.init).toMatchObject({ keepalive: true });

    // Sair da rota sem nada novo não manda a terceira.
    unmount();
    expect(enviadas()).toHaveLength(2);
  });

  it('medição de saída: perda do contexto depois da primeira medição é contada ao sair', async () => {
    const { chamadas } = await abrirAtlas();
    await esperarSistema('esqueleto');
    await esperarDetalhado(chamadas, 'esqueleto');
    const enviadas = () => {
      enviarFila(true);
      return eventosDeUso(chamadas).filter((e) => e.acao === 'atlas_medicao');
    };
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(enviadas()).toHaveLength(1);
    expect((enviadas()[0]?.detalhes as Record<string, unknown>).perdas).toBeUndefined();

    act(() => cenaAtual().opcoes.aoPerderContexto());
    await waitFor(() => expect(simulacao.cenas).toHaveLength(2));
    await esperarSistema('esqueleto');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(enviadas()).toHaveLength(2);
    expect(enviadas()[1]).toMatchObject({ detalhes: { perdas: 1, nivel: 'leve', acabamento: 'simples' } });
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
      { acao: 'atlas_medicao', entidade: 'rota', entidade_id: '/area/atlas', detalhes: { classe: 'desktop', webgl: '2', corpo: 'm' } },
    ]);
  });

  it('apontar erro: envia a estrutura, o tipo, o comentário e a versão do arquivo a que o aviso se refere', async () => {
    const usuario = userEvent.setup();
    const { chamadas, ativos } = await abrirAtlas(undefined, (url, init) =>
      url === '/api/v1/atlas/apontamentos' && init?.method === 'POST' ? respostaJson({ id: 7 }, 201) : undefined,
    );
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(ficha().getByRole('button', { name: 'Apontar erro' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Apontar erro' }));
    expect(dialogo.getByText(/Em: Fêmur \(lado esquerdo\)\./)).toBeInTheDocument();
    expect(dialogo.getByRole('radio', { name: /^Nome/ })).toBeChecked();
    await usuario.click(dialogo.getByRole('radio', { name: 'Texto descritivo' }));
    await usuario.type(dialogo.getByRole('textbox', { name: /O que está errado/ }), '  O texto fala do quadril.  ');
    await usuario.click(dialogo.getByRole('button', { name: 'Enviar aviso' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Apontar erro' })).toBeNull());
    expect(await screen.findByText('Aviso registrado. Obrigado por ajudar na revisão.')).toBeInTheDocument();
    const envio = chamadas.find((c) => c.url === '/api/v1/atlas/apontamentos');
    expect(JSON.parse(String(envio?.init?.body))).toEqual({
      estrutura: 'FMA24475',
      corpo: 'm',
      tipo: 'texto',
      comentario: 'O texto fala do quadril.',
      versao: ativos.corpo.descricoes.sha,
    });
    expect(envio?.init?.headers).toMatchObject({ 'X-CSRF-Token': 'token-csrf-teste' });
  });

  it('apontar erro sem comentário: manda só o necessário, com a versão do modelo quando o erro é do modelo', async () => {
    const usuario = userEvent.setup();
    const { chamadas, ativos } = await abrirAtlas(undefined, (url) =>
      url === '/api/v1/atlas/apontamentos' ? respostaJson({ id: 8 }, 201) : undefined,
    );
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(ficha().getByRole('button', { name: 'Apontar erro' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Apontar erro' }));
    await usuario.click(dialogo.getByRole('radio', { name: /^Modelo 3D/ }));
    await usuario.click(dialogo.getByRole('button', { name: 'Enviar aviso' }));
    await waitFor(() => expect(chamadas.some((c) => c.url === '/api/v1/atlas/apontamentos')).toBe(true));
    const envio = chamadas.find((c) => c.url === '/api/v1/atlas/apontamentos');
    expect(JSON.parse(String(envio?.init?.body))).toEqual({
      estrutura: 'FMA24475',
      corpo: 'm',
      tipo: 'modelo',
      versao: ativos.corpo.sistemas[1]?.arquivos.detalhado.sha,
    });
  });

  it('apontar erro repetido: o limite do servidor aparece escrito no diálogo, que continua aberto', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas(undefined, (url) =>
      url === '/api/v1/atlas/apontamentos'
        ? respostaJson({ erro: 'limite_negocio', mensagem: 'Você já apontou este erro hoje. A equipe vai conferir.', request_id: 'abc' }, 429)
        : undefined,
    );
    await esperarSistema('esqueleto');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);
    await usuario.click(ficha().getByRole('button', { name: 'Apontar erro' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Apontar erro' }));
    await usuario.click(dialogo.getByRole('button', { name: 'Enviar aviso' }));
    expect(await dialogo.findByText('Você já apontou este erro hoje. A equipe vai conferir.')).toBeInTheDocument();
    expect(dialogo.getByRole('button', { name: 'Enviar aviso' })).toBeEnabled();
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

  it('créditos e licenças: malhas, tabela de nomes e textos, com a licença por link seguro', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas();
    await esperarSistema('esqueleto');
    await usuario.click(screen.getByRole('button', { name: 'Créditos e licenças' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Créditos e licenças' }));
    expect(dialogo.getByText(/BodyParts3D, © The Database Center for Life Science/)).toBeInTheDocument();
    expect(dialogo.getByText(/Z-Anatomy \(tabela de termos TA2\) — CC BY-SA 4\.0/)).toBeInTheDocument();
    expect(await dialogo.findByText(/Wikipédia em português \(introdução dos artigos/)).toBeInTheDocument();
    expect(dialogo.getByText(/Wikipédia em inglês .*traduzida automaticamente/)).toBeInTheDocument();
    const licencas = dialogo.getAllByRole('link', { name: /CC BY-SA 4\.0/ });
    expect(licencas).toHaveLength(2);
    for (const link of licencas) {
      expect(link).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    // O endereço dos termos do BodyParts3D segue como texto: o host não está na allowlist.
    expect(dialogo.getByText('https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html').tagName).toBe('SPAN');
  });

  // ---------------------------------------------------------------- corpo feminino (ADR-0031)
  it('dois corpos: abre no masculino, com o seletor e sem o aviso do corpo parcial', async () => {
    const { chamadas } = await abrirAtlas(await fabricarAtivos({ feminino: true }));
    await esperarSistema('esqueleto');
    const seletor = within(screen.getByRole('group', { name: 'Corpo' }));
    expect(seletor.getByRole('radio', { name: 'Masculino (corpo inteiro)' })).toBeChecked();
    expect(seletor.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' })).not.toBeChecked();
    expect(screen.queryByText(/A fonte aberta do corpo feminino/)).toBeNull();
    // Nada do corpo feminino é baixado enquanto ele não é escolhido.
    expect(chamadas.some((c) => c.url.includes('-fem') || c.url.includes('fem-'))).toBe(false);
    expect(eventosDoAtlas(chamadas, 'atlas_corpo_trocar')).toEqual([]);
  });

  it('trocar para o feminino sem ter mexido em nada: desmonta a cena, abre os sistemas padrão dele, avisa o que falta e registra só o corpo', async () => {
    const usuario = userEvent.setup();
    const ativos = await fabricarAtivos({ feminino: true });
    const { chamadas } = await abrirAtlas(ativos);
    await esperarSistema('esqueleto');
    const masculina = cenaAtual();

    const feminino = screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' });
    await usuario.click(feminino);
    await waitFor(() => expect(simulacao.cenas).toHaveLength(2));
    expect(masculina.destruida).toBe(true);
    await esperarSistema('reprodutor');
    await esperarSistema('esqueleto');
    // O seletor não é remontado: o foco fica onde a pessoa estava (teclado e leitor de tela).
    expect(feminino).toBeChecked();
    expect(feminino).toHaveFocus();
    expect(screen.getByText('Corpo feminino aberto: órgãos, mama, pelve e coluna.').closest('[role="status"]')).not.toBeNull();
    expect(
      screen.getByText(
        'A fonte aberta do corpo feminino não tem crânio, costelas, membros nem músculos. Para o corpo inteiro, use o masculino.',
      ),
    ).toBeInTheDocument();
    // Sistemas e arquivos são os do corpo feminino; ninguém tinha escolhido nada, vale o padrão dele.
    expect(screen.queryByText(/Sem correspondente/)).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Ossos e articulações/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Sistema genital/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Placenta e cordão/ })).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /Artérias/ })).toBeNull();
    expect(ficha().queryByRole('heading', { level: 3 })).toBeNull();
    expect(pedidosDe(chamadas, 'indice-fem.json')).toHaveLength(1);
    expect(pedidosDe(chamadas, 'termos-pt-fem.json')).toHaveLength(1);
    expect(pedidosDe(chamadas, 'descricoes-pt-fem.json')).toHaveLength(1);
    const genital = ativos.feminino?.sistemas[1]?.arquivos;
    expect(pedidosDe(chamadas, 'fem-reprodutor-leve.glb').map((c) => c.url)).toEqual([
      `${BASE_ATLAS}fem-reprodutor-leve.glb?v=${genital?.leve.sha}`,
    ]);
    expect(pedidosDe(chamadas, 'fem-placenta-')).toHaveLength(0);
    expect(screen.getByRole('combobox', { name: 'Buscar estrutura' })).toHaveAttribute('placeholder', 'Ex.: útero, ovário, mama');
    // A placenta fica ao lado do corpo no conjunto de origem: o aviso acompanha a caixa do sistema.
    expect(screen.getByRole('checkbox', { name: /Placenta e cordão/ })).toHaveAccessibleDescription(
      /ficam ao lado do corpo, não dentro do útero/,
    );

    // A troca registra só o corpo de destino; a medição do masculino sai ao desmontar, com o corpo dele.
    expect(eventosDoAtlas(chamadas, 'atlas_corpo_trocar').map((e) => e.detalhes)).toEqual([{ corpo: 'f' }]);
    const medicoes = eventosDoAtlas(chamadas, 'atlas_medicao').map((e) => e.detalhes as Record<string, unknown>);
    expect(medicoes.map((m) => m.corpo)).toEqual(['m']);
    expect(JSON.stringify(eventosDoAtlas(chamadas, 'atlas_corpo_trocar'))).not.toMatch(/FMA|UBERON|esqueleto/);
  });

  it('trocar com seleção (ADR-0032): os sistemas correspondentes e o que existe nos dois corpos acompanham; o resto é dito', async () => {
    const usuario = userEvent.setup();
    // Masculino com ossos e artérias ligados e o grupo "Corpo humano" aberto (a raiz existe nos dois corpos).
    const { chamadas } = await abrirAtlas(await fabricarAtivos({ feminino: true }), undefined, `${ROTA}#e=FMA20394&s=arterias,esqueleto`);
    await esperarSistema('esqueleto');
    await esperarSistema('arterias');
    expect(ficha().getByRole('heading', { level: 3, name: 'Corpo humano' })).toBeInTheDocument();

    const feminino = screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' });
    await usuario.click(feminino);
    await waitFor(() => expect(simulacao.cenas).toHaveLength(2));
    await esperarSistema('esqueleto');
    await esperarSistema('reprodutor');
    expect(feminino).toBeChecked();
    expect(feminino).toHaveFocus();
    // "Corpo humano" existe nos dois: continua aberto, agora com o que o corpo feminino tem.
    expect(ficha().getByRole('heading', { level: 3, name: 'Corpo humano' })).toBeInTheDocument();
    expect(screen.queryByText(/aponta para uma estrutura que não está no atlas/)).toBeNull();
    // Ossos acompanham; as artérias não têm correspondente nesta publicação e isso é dito; o que só o
    // feminino tem abre pelo padrão dele (sistema genital ligado, placenta desligada).
    expect(screen.getByRole('checkbox', { name: /Ossos e articulações/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Sistema genital/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Placenta e cordão/ })).not.toBeChecked();
    expect(screen.getByText('Sem correspondente no corpo feminino: Artérias.')).toBeInTheDocument();
    expect(
      screen.getByText('Corpo feminino aberto: órgãos, mama, pelve e coluna. Sem correspondente no corpo feminino: Artérias.').closest('[role="status"]'),
    ).not.toBeNull();
    // A troca continua registrando só o corpo: nem os sistemas nem a estrutura que acompanharam.
    expect(eventosDoAtlas(chamadas, 'atlas_corpo_trocar').map((e) => e.detalhes)).toEqual([{ corpo: 'f' }]);
    expect(JSON.stringify(eventosDoAtlas(chamadas, 'atlas_corpo_trocar'))).not.toMatch(/FMA|UBERON|esqueleto|arterias/);
  });

  it('trocar com uma estrutura que o outro corpo não tem: avisa qual, e a ida e volta devolve o que só um corpo tem', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas(await fabricarAtivos({ feminino: true }));
    await esperarSistema('esqueleto');
    await usuario.click(screen.getByRole('checkbox', { name: /Artérias/ }));
    await esperarSistema('arterias');
    await buscarEEscolher(usuario, 'femur', /Fêmur \(lado esquerdo\)/);

    await usuario.click(screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' }));
    await esperarSistema('reprodutor');
    expect(ficha().queryByRole('heading', { level: 3 })).toBeNull();
    expect(
      screen.getByText(
        'Sem correspondente no corpo feminino: Artérias. A estrutura que estava aberta (Fêmur (lado esquerdo)) não existe no corpo feminino.',
      ),
    ).toBeInTheDocument();
    // Não é um endereço quebrado: o aviso de estrutura inexistente não aparece.
    expect(screen.queryByText(/aponta para uma estrutura que não está no atlas/)).toBeNull();

    // No feminino, liga a placenta; de volta ao masculino, as artérias (que só ele tem aqui) voltam ligadas.
    await usuario.click(screen.getByRole('checkbox', { name: /Placenta e cordão/ }));
    await esperarSistema('placenta');
    await usuario.click(screen.getByRole('radio', { name: 'Masculino (corpo inteiro)' }));
    await waitFor(() => expect(simulacao.cenas).toHaveLength(3));
    await esperarSistema('arterias');
    await esperarSistema('esqueleto');
    expect(screen.getByRole('checkbox', { name: /Artérias/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();
    expect(screen.getByText('Sem correspondente no corpo masculino: Sistema genital, Placenta e cordão.')).toBeInTheDocument();
    expect(screen.queryByText(/A estrutura que estava aberta/)).toBeNull();

    // E outra vez ao feminino: a placenta, ligada na última vez, volta ligada.
    await usuario.click(screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' }));
    await waitFor(() => expect(simulacao.cenas).toHaveLength(4));
    await esperarSistema('placenta');
    expect(screen.getByRole('checkbox', { name: /Placenta e cordão/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Sistema genital/ })).toBeChecked();
    // Nada foi baixado duas vezes, e a troca registrou só o corpo, três vezes.
    for (const arquivo of ['manifesto.json', 'indice.json', 'indice-fem.json', 'termos-pt-fem.json']) {
      expect(pedidosDe(chamadas, arquivo)).toHaveLength(1);
    }
    expect(eventosDoAtlas(chamadas, 'atlas_corpo_trocar').map((e) => e.detalhes)).toEqual([{ corpo: 'f' }, { corpo: 'm' }, { corpo: 'f' }]);
  });

  it('corpo feminino: busca, ficha com identificador UBERON, nome traduzido dito como tal e eventos com o corpo', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas(await fabricarAtivos({ feminino: true }), undefined, `${ROTA}#c=f`);
    await esperarSistema('reprodutor');
    expect(screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' })).toBeChecked();
    // Chegou pelo endereço: não é uma troca, nada é anunciado nem registrado como troca.
    expect(screen.queryByText(/Corpo feminino aberto/)).toBeNull();
    await buscarEEscolher(usuario, 'utero', /^Útero/);
    expect(ficha().getByRole('heading', { level: 3, name: 'Útero' })).toBeInTheDocument();
    expect(ficha().getByText('Sistema genital')).toBeInTheDocument();
    expect(await ficha().findByText('O útero é um órgão muscular oco.')).toBeInTheDocument();
    await waitFor(() => expect(cenaAtual().enquadres.at(-1)?.ids).toEqual(['UBERON0000995']));
    await usuario.click(ficha().getByRole('button', { name: 'Sistema genital feminino' }));
    expect(ficha().getByRole('heading', { level: 3, name: 'Sistema genital feminino' })).toBeInTheDocument();
    expect(ficha().getByText(/Tradução do nome em inglês da fonte, em revisão\./)).toBeInTheDocument();
    expect(cenaAtual().destacadas).toEqual(['FMA7214', 'UBERON0000995']);
    await usuario.click(screen.getByRole('checkbox', { name: /Placenta e cordão/ }));
    await esperarSistema('placenta');

    const eventos = (acao: string) => eventosDoAtlas(chamadas, acao).map((e) => e.detalhes);
    expect(eventos('atlas_estrutura_ver')).toEqual([
      { sistema: 'reprodutor', origem: 'busca', corpo: 'f' },
      { sistema: 'conceito', origem: 'trilha', corpo: 'f' },
    ]);
    expect(eventos('atlas_buscar')).toEqual([{ resultados: 1, corpo: 'f' }]);
    expect(eventos('atlas_sistema_alternar')).toEqual([{ sistema: 'placenta', estado: 'ligado', corpo: 'f' }]);
    expect(eventos('atlas_corpo_trocar')).toEqual([]);
    expect(JSON.stringify(eventosDeUso(chamadas))).not.toMatch(/UBERON|FMA\d|utero|Útero/i);
  });

  it('endereço com o corpo feminino e uma estrutura: abre no mesmo ponto; apontar erro leva o corpo', async () => {
    const usuario = userEvent.setup();
    const ativos = await fabricarAtivos({ feminino: true });
    const { chamadas } = await abrirAtlas(
      ativos,
      (url) => (url === '/api/v1/atlas/apontamentos' ? respostaJson({ id: 9 }, 201) : undefined),
      `${ROTA}#c=f&e=UBERON0000995&s=reprodutor`,
    );
    await esperarSistema('reprodutor');
    expect(ficha().getByRole('heading', { level: 3, name: 'Útero' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Ossos e articulações/ })).not.toBeChecked();
    expect(pedidosDe(chamadas, 'indice.json')).toHaveLength(0);
    await usuario.click(ficha().getByRole('button', { name: 'Apontar erro' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Apontar erro' }));
    await usuario.click(dialogo.getByRole('button', { name: 'Enviar aviso' }));
    await waitFor(() => expect(chamadas.some((c) => c.url === '/api/v1/atlas/apontamentos')).toBe(true));
    const envio = chamadas.find((c) => c.url === '/api/v1/atlas/apontamentos');
    expect(JSON.parse(String(envio?.init?.body))).toEqual({
      estrutura: 'UBERON0000995',
      corpo: 'f',
      tipo: 'nome',
      versao: ativos.feminino?.termos.sha,
    });
  });

  it('estrutura do masculino no endereço do feminino: não existe naquele corpo, avisa e segue', async () => {
    await abrirAtlas(await fabricarAtivos({ feminino: true }), undefined, `${ROTA}#c=f&e=FMA24475`);
    expect(await screen.findByText(/aponta para uma estrutura que não está no atlas/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' })).toBeChecked();
  });

  it('corpo adulterado no endereço, ou corpo que o manifesto não tem: vale o masculino', async () => {
    const { chamadas, unmount } = await abrirAtlas(await fabricarAtivos({ feminino: true }), undefined, `${ROTA}#c=x&s=esqueleto`);
    await esperarSistema('esqueleto');
    expect(screen.getByRole('radio', { name: 'Masculino (corpo inteiro)' })).toBeChecked();
    expect(chamadas.some((c) => c.url.includes('-fem'))).toBe(false);
    unmount();
    simulacao.cenas.length = 0;
    // Publicação só com o masculino: `c=f` não quebra nem mostra seletor.
    const so = await abrirAtlas(undefined, undefined, `${ROTA}#c=f`);
    await esperarSistema('esqueleto');
    expect(screen.queryByRole('group', { name: 'Corpo' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();
    expect(so.chamadas.some((c) => c.url.includes('-fem'))).toBe(false);
  });

  it('voltar ao masculino: não baixa nem confere de novo o que já veio nesta visita', async () => {
    const usuario = userEvent.setup();
    const { chamadas } = await abrirAtlas(await fabricarAtivos({ feminino: true }));
    await esperarSistema('esqueleto');
    await usuario.click(screen.getByRole('radio', { name: 'Feminino (órgãos, mama, pelve e coluna)' }));
    await esperarSistema('reprodutor');
    await usuario.click(screen.getByRole('radio', { name: 'Masculino (corpo inteiro)' }));
    await waitFor(() => expect(simulacao.cenas).toHaveLength(3));
    await esperarSistema('esqueleto');
    expect(screen.getByRole('checkbox', { name: /Ossos e cartilagens/ })).toBeChecked();
    expect(screen.queryByText(/A fonte aberta do corpo feminino/)).toBeNull();
    expect(screen.getByText('Corpo masculino aberto: corpo inteiro.')).toBeInTheDocument();
    for (const arquivo of ['manifesto.json', 'indice.json', 'termos-pt.json', 'descricoes-pt.json', 'indice-fem.json']) {
      expect(pedidosDe(chamadas, arquivo)).toHaveLength(1);
    }
    expect(eventosDoAtlas(chamadas, 'atlas_corpo_trocar').map((e) => e.detalhes)).toEqual([{ corpo: 'f' }, { corpo: 'm' }]);
    expect(eventosDoAtlas(chamadas, 'atlas_medicao').map((e) => (e.detalhes as Record<string, unknown>).corpo)).toEqual(['m', 'f']);
  });

  it('créditos do corpo feminino: HuBMAP e Visible Human, com a licença das malhas por link seguro', async () => {
    const usuario = userEvent.setup();
    await abrirAtlas(await fabricarAtivos({ feminino: true }), undefined, `${ROTA}#c=f`);
    await esperarSistema('reprodutor');
    await usuario.click(screen.getByRole('button', { name: 'Créditos e licenças' }));
    const dialogo = within(await screen.findByRole('dialog', { name: 'Créditos e licenças' }));
    expect(dialogo.getByText(/3D Reference Organ Set for Female, v1\.10\. HuBMAP/)).toBeInTheDocument();
    expect(dialogo.getByText(/Visible Human Female \(U\.S\. National Library of Medicine\)/)).toBeInTheDocument();
    expect(dialogo.getByText(/o cérebro e o linfonodo do conjunto ficaram fora/)).toBeInTheDocument();
    const licenca = dialogo.getByRole('link', { name: /^CC BY 4\.0/ });
    expect(licenca).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
    expect(licenca).toHaveAttribute('rel', 'noopener noreferrer');
    expect(dialogo.queryByText(/BodyParts3D, ©/)).toBeNull();
    expect(dialogo.queryByText('https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html')).toBeNull();
  });
});
