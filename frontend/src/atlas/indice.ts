import { ErroAtlas, ID_SISTEMA, ehObjeto } from './dados';

/**
 * Índice das estruturas do atlas (ADR-0028): junta `indice.json` (BodyParts3D, CC BY 4.0) e
 * `termos-pt.json` (nomes em português e latim, CC BY-SA 4.0), monta a busca e decide o que
 * está visível. Lógica pura, sem tela e sem 3D: é o que os testes unitários cobrem.
 */

export type Lado = 'D' | 'E';
/** De onde veio o nome em português: terminologia (ponte ou nome), Wikidata, ou só o do grupo. */
export type FonteNome = 'ponte' | 'nome' | 'wikidata';

export interface Estrutura {
  id: string;
  sistema: string;
  /** Nome em inglês do BodyParts3D; é o exibido quando não há nome em português. */
  en: string;
  lado: Lado | null;
  pt: string | null;
  la: string | null;
  fonte: FonteNome | null;
  /** Nome em português do grupo a que pertence, quando a própria estrutura não tem. */
  grupo: string | null;
  /** Texto normalizado em que a busca procura. */
  chave: string;
}

export interface Creditos {
  malhas: { licenca: string; atribuicao: string };
  termos: { licenca: string; urlLicenca: string; atribuicao: readonly string[]; alteracoes: string };
}

export interface IndiceAtlas {
  estruturas: readonly Estrutura[];
  porId: ReadonlyMap<string, Estrutura>;
  porSistema: ReadonlyMap<string, readonly Estrutura[]>;
  creditos: Creditos;
}

const ID_ESTRUTURA = /^FMA\d{1,7}$/;
const TETO_ESTRUTURAS = 20_000;
const TAMANHO_NOME = 160;
const FONTES: readonly string[] = ['ponte', 'nome', 'wikidata'];
const ROTULO_LADO: Record<Lado, string> = { D: 'lado direito', E: 'lado esquerdo' };
const PALAVRAS_LADO: Record<Lado, string> = { D: 'direito direita', E: 'esquerdo esquerda' };

/** Minúsculas, sem acento, só letras e dígitos separados por um espaço. */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function texto(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.trim();
  return limpo.length > 0 && limpo.length <= TAMANHO_NOME ? limpo : null;
}

function textoObrigatorio(valor: unknown): string {
  const lido = texto(valor);
  if (lido === null) throw new ErroAtlas('dados_invalidos');
  return lido;
}

function lerCreditos(indice: Record<string, unknown>, termos: Record<string, unknown>): Creditos {
  const atribuicao = Array.isArray(termos.atribuicao) ? termos.atribuicao.map(textoObrigatorio) : [];
  if (atribuicao.length === 0) throw new ErroAtlas('dados_invalidos');
  const urlLicenca = textoObrigatorio(termos.url_licenca);
  if (!urlLicenca.startsWith('https://creativecommons.org/')) throw new ErroAtlas('dados_invalidos');
  return {
    malhas: { licenca: textoObrigatorio(indice.licenca), atribuicao: textoObrigatorio(indice.atribuicao) },
    termos: {
      licenca: textoObrigatorio(termos.licenca),
      urlLicenca,
      atribuicao,
      alteracoes: textoObrigatorio(termos.alteracoes),
    },
  };
}

/** Valida e junta os dois arquivos. Entrada fora do formato recusa o conjunto inteiro. */
export function montarIndice(indiceBruto: unknown, termosBruto: unknown, sistemas: ReadonlySet<string>): IndiceAtlas {
  if (!ehObjeto(indiceBruto) || !ehObjeto(termosBruto)) throw new ErroAtlas('dados_invalidos');
  if (indiceBruto.versao !== 1 || termosBruto.versao !== 1) throw new ErroAtlas('dados_invalidos');
  const lista = indiceBruto.estruturas;
  const termos = termosBruto.termos;
  if (!Array.isArray(lista) || lista.length === 0 || lista.length > TETO_ESTRUTURAS || !ehObjeto(termos)) {
    throw new ErroAtlas('dados_invalidos');
  }

  const estruturas: Estrutura[] = [];
  const porId = new Map<string, Estrutura>();
  const porSistema = new Map<string, Estrutura[]>();
  for (const item of lista as unknown[]) {
    if (!ehObjeto(item)) throw new ErroAtlas('dados_invalidos');
    const { id, s: sistema } = item;
    if (typeof id !== 'string' || !ID_ESTRUTURA.test(id) || porId.has(id)) throw new ErroAtlas('dados_invalidos');
    if (typeof sistema !== 'string' || !ID_SISTEMA.test(sistema) || !sistemas.has(sistema)) {
      throw new ErroAtlas('dados_invalidos');
    }
    const lado: Lado | null = item.l === 'D' || item.l === 'E' ? item.l : null;
    if (item.l !== undefined && lado === null) throw new ErroAtlas('dados_invalidos');
    const en = textoObrigatorio(item.en);
    const termo = termos[id];
    const pt = ehObjeto(termo) ? texto(termo.pt) : null;
    const fonte = ehObjeto(termo) && typeof termo.f === 'string' && FONTES.includes(termo.f) ? (termo.f as FonteNome) : null;
    const estrutura: Estrutura = {
      id,
      sistema,
      en,
      lado,
      pt,
      la: ehObjeto(termo) ? texto(termo.la) : null,
      fonte: pt ? fonte : null,
      grupo: ehObjeto(termo) && !pt ? texto(termo.g) : null,
      chave: '',
    };
    estrutura.chave = [estrutura.pt, estrutura.la, estrutura.en, estrutura.lado ? PALAVRAS_LADO[estrutura.lado] : null]
      .filter((parte): parte is string => parte !== null)
      .map(normalizarBusca)
      .join(' | ');
    estruturas.push(estrutura);
    porId.set(id, estrutura);
    const doSistema = porSistema.get(sistema);
    if (doSistema) doSistema.push(estrutura);
    else porSistema.set(sistema, [estrutura]);
  }
  const comparar = new Intl.Collator('pt-BR', { sensitivity: 'base' });
  for (const doSistema of porSistema.values()) doSistema.sort((a, b) => comparar.compare(nomeCompleto(a), nomeCompleto(b)));
  return { estruturas, porId, porSistema, creditos: lerCreditos(indiceBruto, termosBruto) };
}

/** Nome principal: o português quando existe; senão o inglês da fonte. */
export function nomePrincipal(estrutura: Estrutura): string {
  return estrutura.pt ?? estrutura.en;
}

/** Nome com o lado. O inglês já traz "left"/"right", então o lado só acompanha o português. */
export function nomeCompleto(estrutura: Estrutura): string {
  if (estrutura.pt && estrutura.lado) return `${estrutura.pt} (${ROTULO_LADO[estrutura.lado]})`;
  return nomePrincipal(estrutura);
}

/**
 * Busca por todas as palavras digitadas, sem acento, em português, latim e inglês.
 * Ordem: nome que começa pelo texto, depois palavra que começa por ele, depois o resto;
 * em cada faixa, o nome mais curto primeiro. Sem expressão regular vinda do usuário.
 */
export function buscar(indice: IndiceAtlas, consulta: string, limite = 12): Estrutura[] {
  const palavras = normalizarBusca(consulta).split(' ').filter(Boolean).slice(0, 8);
  if (palavras.length === 0) return [];
  const inteira = palavras.join(' ');
  const achados: { estrutura: Estrutura; faixa: number; tamanho: number }[] = [];
  for (const estrutura of indice.estruturas) {
    if (!palavras.every((palavra) => estrutura.chave.includes(palavra))) continue;
    const nome = normalizarBusca(nomePrincipal(estrutura));
    const faixa = nome.startsWith(inteira) ? 0 : nome.split(' ').some((p) => p.startsWith(palavras[0] ?? '')) ? 1 : 2;
    achados.push({ estrutura, faixa, tamanho: nome.length });
  }
  achados.sort((a, b) => a.faixa - b.faixa || a.tamanho - b.tamanho || a.estrutura.id.localeCompare(b.estrutura.id));
  return achados.slice(0, Math.max(1, limite)).map((a) => a.estrutura);
}

/** O que o associado escolheu ver: sistemas ligados, estruturas ocultas e a isolada. */
export interface Visao {
  sistemas: ReadonlySet<string>;
  ocultas: ReadonlySet<string>;
  isolada: string | null;
}

export function estruturaVisivel(estrutura: Estrutura, visao: Visao): boolean {
  if (visao.isolada !== null) return estrutura.id === visao.isolada;
  return visao.sistemas.has(estrutura.sistema) && !visao.ocultas.has(estrutura.id);
}

/** Conjunto novo com o item incluído ou retirado (os estados do React não são mutados). */
export function alternar<T>(conjunto: ReadonlySet<T>, item: T, incluir: boolean): Set<T> {
  const novo = new Set(conjunto);
  if (incluir) novo.add(item);
  else novo.delete(item);
  return novo;
}
