import { ErroAtlas, ehObjeto } from './dados';
import { ID_NO } from './indice';

/**
 * Textos descritivos do atlas (ADR-0029): `descricoes-pt.json`, gerado fora da aplicação a partir
 * da introdução de artigos da Wikipédia (CC BY-SA 4.0) e, quando existir, do texto revisto pela APM.
 *
 * O arquivo é de terceiros na origem, então nada dele vira HTML nem endereço: o texto entra como
 * texto do React e os links de atribuição são montados aqui, só com o idioma (dois valores) e
 * números (`pageid`, `revid`). Lógica pura; a tela decide como mostrar.
 */

export type OrigemTexto = 'wikipedia-pt' | 'wikipedia-en' | 'apm';

export interface FonteTexto {
  /** Título do artigo, no idioma de origem. */
  titulo: string;
  /** Endereço permanente da revisão usada. */
  urlArtigo: string;
  /** Histórico do artigo: é onde a licença manda apontar para os autores. */
  urlAutores: string;
}

export interface Descricao {
  origem: OrigemTexto;
  paragrafos: readonly string[];
  /** Só a parte inicial da introdução coube. */
  cortado: boolean;
  /** Ausente no texto da APM. */
  fonte: FonteTexto | null;
  /** O texto é de outro nó (o conceito sem lado ou o grupo), não da estrutura em si. */
  sobre: string | null;
}

export interface CreditosTextos {
  licenca: string;
  urlLicenca: string;
  atribuicao: readonly string[];
  alteracoes: string;
  /** Data da captura por idioma (`AAAA-MM-DD`). */
  capturadoEm: Readonly<Record<string, string>>;
}

export interface DescricoesAtlas {
  porId: ReadonlyMap<string, Descricao>;
  creditos: CreditosTextos;
}

const VERSAO = 1;
const CHAVE_ARTIGO = /^(pt|en):([1-9]\d{0,9})$/;
const DATA = /^20\d{2}-\d{2}-\d{2}$/;
const TETO_ARTIGOS = 20_000;
const TETO_CONCEITOS = 40_000;
// Os tetos de texto e de parágrafos são os mesmos de ferramentas/atlas/preparar.py (TETO_TEXTO_PAGINA,
// TETO_PARAGRAFOS): o pipeline para se passar deles. Mudar aqui e lá, juntos.
const TETO_TEXTO = 2500;
const TETO_TITULO = 200;
const TETO_LINHA = 400;
const TETO_PARAGRAFOS = 24;
const HOSTS: Record<'pt' | 'en', string> = { pt: 'pt.wikipedia.org', en: 'en.wikipedia.org' };

function linha(valor: unknown, teto: number): string {
  if (typeof valor !== 'string') throw new ErroAtlas('dados_invalidos');
  const limpo = valor.trim();
  if (limpo.length === 0 || limpo.length > teto) throw new ErroAtlas('dados_invalidos');
  return limpo;
}

function paragrafos(valor: unknown): string[] {
  const texto = linha(valor, TETO_TEXTO);
  const partes = texto
    .split('\n')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (partes.length === 0 || partes.length > TETO_PARAGRAFOS) throw new ErroAtlas('dados_invalidos');
  return partes;
}

function inteiroPositivo(valor: unknown): number {
  if (typeof valor !== 'number' || !Number.isSafeInteger(valor) || valor <= 0) throw new ErroAtlas('dados_invalidos');
  return valor;
}

interface Artigo {
  origem: OrigemTexto;
  paragrafos: readonly string[];
  cortado: boolean;
  fonte: FonteTexto;
}

function lerArtigo(chave: string, bruto: unknown): Artigo {
  const partes = CHAVE_ARTIGO.exec(chave);
  if (!partes || !ehObjeto(bruto)) throw new ErroAtlas('dados_invalidos');
  const idioma = partes[1] as 'pt' | 'en';
  if (bruto.o !== idioma) throw new ErroAtlas('dados_invalidos');
  const revisao = inteiroPositivo(bruto.r);
  if (bruto.c !== undefined && bruto.c !== 1) throw new ErroAtlas('dados_invalidos');
  const base = `https://${HOSTS[idioma]}/w/index.php`;
  return {
    origem: idioma === 'pt' ? 'wikipedia-pt' : 'wikipedia-en',
    paragrafos: paragrafos(bruto.t),
    cortado: bruto.c === 1,
    fonte: {
      titulo: linha(bruto.ti, TETO_TITULO),
      urlArtigo: `${base}?oldid=${revisao}`,
      urlAutores: `${base}?curid=${partes[2]}&action=history`,
    },
  };
}

function lerCreditos(bruto: Record<string, unknown>): CreditosTextos {
  const atribuicao = Array.isArray(bruto.atribuicao) ? bruto.atribuicao.map((item) => linha(item, TETO_LINHA)) : [];
  if (atribuicao.length === 0) throw new ErroAtlas('dados_invalidos');
  const urlLicenca = linha(bruto.url_licenca, TETO_LINHA);
  if (!urlLicenca.startsWith('https://creativecommons.org/')) throw new ErroAtlas('dados_invalidos');
  const capturadoEm: Record<string, string> = {};
  if (ehObjeto(bruto.capturado_em)) {
    for (const idioma of ['pt', 'en']) {
      const data = bruto.capturado_em[idioma];
      if (typeof data === 'string' && DATA.test(data)) capturadoEm[idioma] = data;
    }
  }
  return {
    licenca: linha(bruto.licenca, TETO_LINHA),
    urlLicenca,
    atribuicao,
    alteracoes: linha(bruto.alteracoes, TETO_LINHA * 2),
    capturadoEm,
  };
}

/** Valida o arquivo inteiro; qualquer entrada fora do formato recusa o conjunto. */
export function montarDescricoes(bruto: unknown): DescricoesAtlas {
  if (!ehObjeto(bruto) || bruto.versao !== VERSAO) throw new ErroAtlas('dados_invalidos');
  const { artigos: artigosBrutos, conceitos, apm } = bruto;
  if (!ehObjeto(artigosBrutos) || !ehObjeto(conceitos) || !ehObjeto(apm)) throw new ErroAtlas('dados_invalidos');
  const chavesArtigos = Object.keys(artigosBrutos);
  const chavesConceitos = Object.keys(conceitos);
  if (chavesArtigos.length > TETO_ARTIGOS || chavesConceitos.length > TETO_CONCEITOS) throw new ErroAtlas('dados_invalidos');

  const artigos = new Map<string, Artigo>();
  for (const chave of chavesArtigos) artigos.set(chave, lerArtigo(chave, artigosBrutos[chave]));

  const porId = new Map<string, Descricao>();
  for (const id of chavesConceitos) {
    const entrada = conceitos[id];
    if (!ID_NO.test(id) || !ehObjeto(entrada) || typeof entrada.a !== 'string') throw new ErroAtlas('dados_invalidos');
    const artigo = artigos.get(entrada.a);
    if (!artigo) throw new ErroAtlas('dados_invalidos');
    const sobre = entrada.de;
    if (sobre !== undefined && (typeof sobre !== 'string' || !ID_NO.test(sobre) || sobre === id)) {
      throw new ErroAtlas('dados_invalidos');
    }
    porId.set(id, { ...artigo, sobre: sobre ?? null });
  }
  // O texto revisto pela APM prevalece sobre o de fonte aberta.
  for (const [id, entrada] of Object.entries(apm)) {
    if (!ID_NO.test(id) || !ehObjeto(entrada)) throw new ErroAtlas('dados_invalidos');
    porId.set(id, { origem: 'apm', paragrafos: paragrafos(entrada.t), cortado: false, fonte: null, sobre: null });
  }
  return { porId, creditos: lerCreditos(bruto) };
}
