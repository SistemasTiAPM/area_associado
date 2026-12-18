/**
 * Ativos do atlas de anatomia (ADR-0028, ADR-0029, ADR-0031): manifesto, índice de estruturas,
 * termos, textos descritivos e malhas, por corpo (masculino e feminino).
 *
 * São arquivos estáticos e públicos, gerados fora da aplicação (`ferramentas/atlas/`) e
 * servidos da própria origem em `/static/spa/atlas/`. Nada aqui passa pela API nem carrega
 * dado do associado; por isso o pedido vai sem cookie. Tudo o que chega é conferido antes de
 * ser usado: formato, nome de arquivo, tamanho e resumo sha256 declarados no manifesto.
 */

export const NIVEIS = ['leve', 'detalhado'] as const;
export type NivelAtlas = (typeof NIVEIS)[number];

export interface ArquivoAtlas {
  arquivo: string;
  /** Primeiros 16 dígitos hexadecimais do sha256 do arquivo; também é a versão na URL. */
  sha: string;
  bytes: number;
}

export interface MalhaAtlas extends ArquivoAtlas {
  triangulos: number;
}

export interface SistemaAtlas {
  id: string;
  nome: string;
  estruturas: number;
  arquivos: Record<NivelAtlas, MalhaAtlas>;
}

/** Corpo do atlas: `m` é o masculino (corpo inteiro), `f` o feminino (parcial; ADR-0031). */
export const CORPOS = ['m', 'f'] as const;
export type IdCorpo = (typeof CORPOS)[number];

/** Tudo o que pertence a um corpo: cada um tem índice, termos, textos e malhas próprios. */
export interface CorpoAtlas {
  id: IdCorpo;
  indice: ArquivoAtlas;
  termos: ArquivoAtlas;
  /** Textos descritivos (Wikipédia, CC BY-SA 4.0): baixados depois do índice, sem travar a tela. */
  descricoes: ArquivoAtlas;
  /** Sistemas ligados ao abrir o corpo, na ordem do manifesto. */
  padrao: readonly string[];
  sistemas: readonly SistemaAtlas[];
}

export interface Manifesto {
  corpos: readonly CorpoAtlas[];
}

export type CodigoErroAtlas = 'ausente' | 'rede' | 'dados_invalidos' | 'integridade';

export class ErroAtlas extends Error {
  readonly codigo: CodigoErroAtlas;

  constructor(codigo: CodigoErroAtlas) {
    super(codigo);
    this.name = 'ErroAtlas';
    this.codigo = codigo;
  }
}

const BASE = `${import.meta.env.BASE_URL}atlas/`;
const NOME_JSON = /^[a-z][a-z0-9-]{0,31}\.json$/;
const NOME_GLB = /^(?:fem-)?[a-z]{3,16}-(leve|detalhado)\.glb$/;
/** Prefixo dos arquivos de malha de cada corpo (os do masculino não têm). */
const PREFIXO_GLB: Record<IdCorpo, string> = { m: '', f: 'fem-' };
const SHA = /^[0-9a-f]{16}$/;
export const ID_SISTEMA = /^[a-z]{3,16}$/;
const TETO_JSON = 4 * 1024 * 1024;
const TETO_GLB = 64 * 1024 * 1024;
const TETO_SISTEMAS = 32;
const VERSAO_MANIFESTO = 3;

export function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function inteiroAte(valor: unknown, maximo: number): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0 && valor <= maximo;
}

function lerArquivo(bruto: unknown, nome: RegExp, teto: number): ArquivoAtlas {
  if (!ehObjeto(bruto)) throw new ErroAtlas('dados_invalidos');
  const { arquivo, sha, bytes } = bruto;
  if (typeof arquivo !== 'string' || !nome.test(arquivo)) throw new ErroAtlas('dados_invalidos');
  if (typeof sha !== 'string' || !SHA.test(sha)) throw new ErroAtlas('dados_invalidos');
  if (!inteiroAte(bytes, teto) || bytes === 0) throw new ErroAtlas('dados_invalidos');
  return { arquivo, sha, bytes };
}

function lerMalha(bruto: unknown, corpo: IdCorpo, sistema: string, nivel: NivelAtlas): MalhaAtlas {
  const arquivo = lerArquivo(bruto, NOME_GLB, TETO_GLB);
  if (arquivo.arquivo !== `${PREFIXO_GLB[corpo]}${sistema}-${nivel}.glb`) throw new ErroAtlas('dados_invalidos');
  const triangulos = ehObjeto(bruto) ? bruto.triangulos : undefined;
  if (!inteiroAte(triangulos, 50_000_000)) throw new ErroAtlas('dados_invalidos');
  return { ...arquivo, triangulos };
}

function ehIdCorpo(valor: unknown): valor is IdCorpo {
  return typeof valor === 'string' && (CORPOS as readonly string[]).includes(valor);
}

function lerCorpo(bruto: unknown): CorpoAtlas {
  if (!ehObjeto(bruto) || !ehIdCorpo(bruto.id) || !Array.isArray(bruto.sistemas) || !Array.isArray(bruto.padrao)) {
    throw new ErroAtlas('dados_invalidos');
  }
  const corpo = bruto.id;
  if (bruto.sistemas.length === 0 || bruto.sistemas.length > TETO_SISTEMAS) throw new ErroAtlas('dados_invalidos');
  const vistos = new Set<string>();
  const sistemas = bruto.sistemas.map((item: unknown): SistemaAtlas => {
    if (!ehObjeto(item) || !ehObjeto(item.arquivos)) throw new ErroAtlas('dados_invalidos');
    const { id, nome, estruturas } = item;
    if (typeof id !== 'string' || !ID_SISTEMA.test(id) || vistos.has(id)) throw new ErroAtlas('dados_invalidos');
    if (typeof nome !== 'string' || nome.length === 0 || nome.length > 60) throw new ErroAtlas('dados_invalidos');
    if (!inteiroAte(estruturas, 20_000)) throw new ErroAtlas('dados_invalidos');
    vistos.add(id);
    return {
      id,
      nome,
      estruturas,
      arquivos: {
        leve: lerMalha(item.arquivos.leve, corpo, id, 'leve'),
        detalhado: lerMalha(item.arquivos.detalhado, corpo, id, 'detalhado'),
      },
    };
  });
  const padrao = bruto.padrao.map((id: unknown): string => {
    if (typeof id !== 'string' || !vistos.has(id)) throw new ErroAtlas('dados_invalidos');
    return id;
  });
  if (padrao.length === 0 || new Set(padrao).size !== padrao.length) throw new ErroAtlas('dados_invalidos');
  return {
    id: corpo,
    indice: lerArquivo(bruto.indice, NOME_JSON, TETO_JSON),
    termos: lerArquivo(bruto.termos, NOME_JSON, TETO_JSON),
    descricoes: lerArquivo(bruto.descricoes, NOME_JSON, TETO_JSON),
    padrao,
    sistemas,
  };
}

/** Valida o manifesto inteiro; qualquer campo fora do esperado recusa o conjunto. */
export function lerManifesto(bruto: unknown): Manifesto {
  if (!ehObjeto(bruto) || bruto.versao !== VERSAO_MANIFESTO || !Array.isArray(bruto.corpos)) throw new ErroAtlas('dados_invalidos');
  if (bruto.corpos.length === 0 || bruto.corpos.length > CORPOS.length) throw new ErroAtlas('dados_invalidos');
  const corpos = bruto.corpos.map(lerCorpo);
  const arquivos = corpos.flatMap((corpo) => [
    corpo.indice.arquivo,
    corpo.termos.arquivo,
    corpo.descricoes.arquivo,
    ...corpo.sistemas.flatMap((sistema) => [sistema.arquivos.leve.arquivo, sistema.arquivos.detalhado.arquivo]),
  ]);
  // Cada corpo aparece uma vez e nenhum arquivo serve a dois corpos (nem a dois papéis).
  if (new Set(corpos.map((corpo) => corpo.id)).size !== corpos.length || new Set(arquivos).size !== arquivos.length) {
    throw new ErroAtlas('dados_invalidos');
  }
  // O masculino é o corpo com que o atlas abre: sem ele não há atlas.
  if (!corpos.some((corpo) => corpo.id === 'm')) throw new ErroAtlas('dados_invalidos');
  return { corpos };
}

/** Corpo pedido ou, se o manifesto não o tiver, o masculino (que `lerManifesto` garante). */
export function corpoDoManifesto(manifesto: Manifesto, id: IdCorpo): CorpoAtlas {
  const corpo = manifesto.corpos.find((item) => item.id === id) ?? manifesto.corpos.find((item) => item.id === 'm');
  if (!corpo) throw new ErroAtlas('dados_invalidos');
  return corpo;
}

/** URL do ativo com a versão na query: o servidor responde `immutable` para `?v=` (ADR-0028). */
export function urlAtivo(ativo: ArquivoAtlas): string {
  return `${BASE}${ativo.arquivo}?v=${ativo.sha}`;
}

export function abortado(falha: unknown): boolean {
  return falha instanceof DOMException && falha.name === 'AbortError';
}

async function pedir(url: string, sinal: AbortSignal, cache: RequestCache): Promise<Response> {
  let resposta: Response;
  try {
    resposta = await fetch(url, { credentials: 'omit', redirect: 'error', signal: sinal, cache });
  } catch (falha) {
    if (abortado(falha)) throw falha;
    throw new ErroAtlas('rede');
  }
  if (resposta.status === 404) throw new ErroAtlas('ausente');
  if (!resposta.ok) throw new ErroAtlas('rede');
  return resposta;
}

async function corpo(resposta: Response): Promise<ArrayBuffer> {
  try {
    return await resposta.arrayBuffer();
  } catch (falha) {
    if (abortado(falha)) throw falha;
    throw new ErroAtlas('rede');
  }
}

function hexadecimal(dados: ArrayBuffer): string {
  return Array.from(new Uint8Array(dados), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Confere tamanho e sha256 contra o manifesto (arquivo trocado, truncado ou de outra versão). */
async function conferir(dados: ArrayBuffer, ativo: ArquivoAtlas): Promise<void> {
  if (dados.byteLength !== ativo.bytes) throw new ErroAtlas('integridade');
  // `crypto.subtle` só existe em contexto seguro (https e localhost); fora dele vale o tamanho.
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return;
  const resumo = hexadecimal(await subtle.digest('SHA-256', dados));
  if (!resumo.startsWith(ativo.sha)) throw new ErroAtlas('integridade');
}

/** O manifesto é o único arquivo sem versão na URL: sempre revalidado com o servidor. */
export async function buscarManifesto(sinal: AbortSignal): Promise<Manifesto> {
  const dados = await corpo(await pedir(`${BASE}manifesto.json`, sinal, 'no-cache'));
  if (dados.byteLength > TETO_JSON) throw new ErroAtlas('dados_invalidos');
  return lerManifesto(decodificarJson(dados));
}

function decodificarJson(dados: ArrayBuffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(dados)) as unknown;
  } catch {
    throw new ErroAtlas('dados_invalidos');
  }
}

export async function buscarJson(ativo: ArquivoAtlas, sinal: AbortSignal): Promise<unknown> {
  const dados = await corpo(await pedir(urlAtivo(ativo), sinal, 'default'));
  await conferir(dados, ativo);
  return decodificarJson(dados);
}

export async function buscarMalha(ativo: MalhaAtlas, sinal: AbortSignal): Promise<ArrayBuffer> {
  const dados = await corpo(await pedir(urlAtivo(ativo), sinal, 'default'));
  await conferir(dados, ativo);
  return dados;
}
