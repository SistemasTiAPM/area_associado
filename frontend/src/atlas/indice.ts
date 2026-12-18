import { ErroAtlas, ID_SISTEMA, ehObjeto } from './dados';

/**
 * Índice do atlas (ADR-0028, ADR-0029, ADR-0031): junta o índice de um corpo (`indice.json`, do
 * BodyParts3D, ou `indice-fem.json`, do HuBMAP; os dois CC BY 4.0) e os termos dele
 * (`termos-pt*.json`, nomes em português e latim, CC BY-SA 4.0), monta a busca, a navegação
 * ("parte de", "tipo", "contém") e decide o que está visível. Lógica pura, sem tela e sem 3D:
 * é o que os testes unitários cobrem.
 *
 * O identificador de cada nó é o da ontologia de origem: FMA nos dois corpos, UBERON só no
 * feminino (a fonte dele usa as duas).
 *
 * Há dois tipos de nó: a **estrutura**, que tem malha no modelo, e o **conceito**, que só
 * agrupa (uma região como "coxa", uma classe como "osso longo"). Os dois têm endereço e ficha.
 */

export type Lado = 'D' | 'E';
/**
 * De onde veio o nome em português: terminologia (ponte ou nome), Wikidata, tradução do rótulo
 * em inglês da fonte (corpo feminino, em revisão) ou revisão da APM.
 */
export type FonteNome = 'ponte' | 'nome' | 'wikidata' | 'traducao' | 'apm';

interface NoBase {
  id: string;
  /** Nome em inglês da fonte das malhas; é o exibido quando não há nome em português. */
  en: string;
  pt: string | null;
  la: string | null;
  fonte: FonteNome | null;
  /** Nó que o contém na árvore de partes ("parte de"). */
  parte: string | null;
  /** Classe a que pertence ("tipo"). */
  tipo: string | null;
  /** Lado, quando o nome em português não o diz (o inglês da fonte já traz "left"/"right"). */
  lado: Lado | null;
  /** Texto normalizado em que a busca procura. */
  chave: string;
}

export interface Estrutura extends NoBase {
  especie: 'estrutura';
  sistema: string;
  /** Nome em português do grupo a que pertence, quando a própria estrutura não tem. */
  grupo: string | null;
  /** Outros nomes em português (só para a busca e para a ficha). */
  apelidos: readonly string[];
}

export interface Conceito extends NoBase {
  especie: 'conceito';
}

export type No = Estrutura | Conceito;

export interface Creditos {
  malhas: { licenca: string; atribuicao: string };
  termos: { licenca: string; urlLicenca: string; atribuicao: readonly string[]; alteracoes: string };
}

export interface IndiceAtlas {
  estruturas: readonly Estrutura[];
  porId: ReadonlyMap<string, Estrutura>;
  conceitos: ReadonlyMap<string, Conceito>;
  porSistema: ReadonlyMap<string, readonly Estrutura[]>;
  /** Filhos diretos por "parte de" e por "tipo", já em ordem alfabética. */
  partes: ReadonlyMap<string, readonly No[]>;
  tipos: ReadonlyMap<string, readonly No[]>;
  creditos: Creditos;
  /** Estruturas alcançadas a partir de cada nó (memória de `estruturasDe`). */
  alcance: Map<string, ReadonlySet<string>>;
}

export const ID_NO = /^(?:FMA\d{1,7}|UBERON\d{7})$/;
const VERSAO = 2;
const TETO_ESTRUTURAS = 20_000;
const TETO_CONCEITOS = 20_000;
const TAMANHO_NOME = 160;
const TETO_APELIDOS = 8;
const TETO_PASSOS = 64;
const FONTES: readonly string[] = ['ponte', 'nome', 'wikidata', 'traducao', 'apm'];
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

function referencia(valor: unknown): string | null {
  if (valor === undefined) return null;
  if (typeof valor !== 'string' || !ID_NO.test(valor)) throw new ErroAtlas('dados_invalidos');
  return valor;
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

/** Lado do nó no arquivo: ausente = sem lado; valor fora de "D"/"E" recusa o conjunto. */
function ladoDe(valor: unknown): Lado | null {
  if (valor === undefined) return null;
  if (valor !== 'D' && valor !== 'E') throw new ErroAtlas('dados_invalidos');
  return valor;
}

function nomesDoTermo(termo: unknown): Pick<NoBase, 'pt' | 'la' | 'fonte'> {
  const pt = ehObjeto(termo) ? texto(termo.pt) : null;
  const fonte = ehObjeto(termo) && typeof termo.f === 'string' && FONTES.includes(termo.f) ? (termo.f as FonteNome) : null;
  return { pt, la: ehObjeto(termo) ? texto(termo.la) : null, fonte: pt ? fonte : null };
}

function apelidosDoTermo(termo: unknown): string[] {
  if (!ehObjeto(termo) || !Array.isArray(termo.ap)) return [];
  return termo.ap
    .map(texto)
    .filter((apelido): apelido is string => apelido !== null)
    .slice(0, TETO_APELIDOS);
}

function chaveDeBusca(partes: readonly (string | null)[]): string {
  return partes
    .filter((parte): parte is string => parte !== null)
    .map(normalizarBusca)
    .join(' | ');
}

/** Valida e junta os dois arquivos. Entrada fora do formato recusa o conjunto inteiro. */
export function montarIndice(indiceBruto: unknown, termosBruto: unknown, sistemas: ReadonlySet<string>): IndiceAtlas {
  if (!ehObjeto(indiceBruto) || !ehObjeto(termosBruto)) throw new ErroAtlas('dados_invalidos');
  if (indiceBruto.versao !== VERSAO || termosBruto.versao !== VERSAO) throw new ErroAtlas('dados_invalidos');
  const lista = indiceBruto.estruturas;
  const listaConceitos = indiceBruto.conceitos;
  const termos = termosBruto.termos;
  if (!Array.isArray(lista) || lista.length === 0 || lista.length > TETO_ESTRUTURAS || !ehObjeto(termos)) {
    throw new ErroAtlas('dados_invalidos');
  }
  if (!Array.isArray(listaConceitos) || listaConceitos.length > TETO_CONCEITOS) throw new ErroAtlas('dados_invalidos');

  const estruturas: Estrutura[] = [];
  const porId = new Map<string, Estrutura>();
  const conceitos = new Map<string, Conceito>();
  const porSistema = new Map<string, Estrutura[]>();
  for (const item of lista as unknown[]) {
    if (!ehObjeto(item)) throw new ErroAtlas('dados_invalidos');
    const { id, s: sistema } = item;
    if (typeof id !== 'string' || !ID_NO.test(id) || porId.has(id)) throw new ErroAtlas('dados_invalidos');
    if (typeof sistema !== 'string' || !ID_SISTEMA.test(sistema) || !sistemas.has(sistema)) {
      throw new ErroAtlas('dados_invalidos');
    }
    const lado = ladoDe(item.l);
    const termo = termos[id];
    const nomes = nomesDoTermo(termo);
    const apelidos = apelidosDoTermo(termo);
    const en = textoObrigatorio(item.en);
    const estrutura: Estrutura = {
      especie: 'estrutura',
      id,
      sistema,
      en,
      lado,
      ...nomes,
      grupo: ehObjeto(termo) && !nomes.pt ? texto(termo.g) : null,
      apelidos,
      parte: referencia(item.p),
      tipo: referencia(item.t),
      chave: chaveDeBusca([nomes.pt, nomes.la, en, lado ? PALAVRAS_LADO[lado] : null, ...apelidos]),
    };
    estruturas.push(estrutura);
    porId.set(id, estrutura);
    const doSistema = porSistema.get(sistema);
    if (doSistema) doSistema.push(estrutura);
    else porSistema.set(sistema, [estrutura]);
  }
  for (const item of listaConceitos as unknown[]) {
    if (!ehObjeto(item)) throw new ErroAtlas('dados_invalidos');
    const { id } = item;
    if (typeof id !== 'string' || !ID_NO.test(id) || porId.has(id) || conceitos.has(id)) throw new ErroAtlas('dados_invalidos');
    const lado = ladoDe(item.l);
    const nomes = nomesDoTermo(termos[id]);
    const en = textoObrigatorio(item.en);
    conceitos.set(id, {
      especie: 'conceito',
      id,
      en,
      lado,
      ...nomes,
      parte: referencia(item.p),
      tipo: referencia(item.t),
      chave: chaveDeBusca([nomes.pt, nomes.la, en, lado ? PALAVRAS_LADO[lado] : null]),
    });
  }

  const comparar = new Intl.Collator('pt-BR', { sensitivity: 'base' });
  const partes = new Map<string, No[]>();
  const tipos = new Map<string, No[]>();
  const existe = (id: string): boolean => porId.has(id) || conceitos.has(id);
  for (const no of [...estruturas, ...conceitos.values()]) {
    // Referência para nó que não veio no arquivo é erro do pipeline: recusa, não remenda.
    if (no.parte !== null && (!existe(no.parte) || no.parte === no.id)) throw new ErroAtlas('dados_invalidos');
    if (no.tipo !== null && (!existe(no.tipo) || no.tipo === no.id)) throw new ErroAtlas('dados_invalidos');
    for (const [pai, mapa] of [
      [no.parte, partes],
      [no.tipo, tipos],
    ] as const) {
      if (pai === null) continue;
      const filhos = mapa.get(pai);
      if (filhos) filhos.push(no);
      else mapa.set(pai, [no]);
    }
  }
  const porNome = (a: No, b: No): number => comparar.compare(nomeCompleto(a), nomeCompleto(b)) || a.id.localeCompare(b.id);
  for (const doSistema of porSistema.values()) doSistema.sort(porNome);
  for (const filhos of partes.values()) filhos.sort(porNome);
  for (const filhos of tipos.values()) filhos.sort(porNome);
  return {
    estruturas,
    porId,
    conceitos,
    porSistema,
    partes,
    tipos,
    creditos: lerCreditos(indiceBruto, termosBruto),
    alcance: new Map(),
  };
}

export function noDe(indice: IndiceAtlas, id: string): No | undefined {
  return indice.porId.get(id) ?? indice.conceitos.get(id);
}

/** Nome principal: o português quando existe; senão o inglês da fonte. */
export function nomePrincipal(no: No): string {
  return no.pt ?? no.en;
}

/** Nome com o lado. O inglês já traz "left"/"right", então o lado só acompanha o português. */
export function nomeCompleto(no: No): string {
  if (no.pt && no.lado) return `${no.pt} (${ROTULO_LADO[no.lado]})`;
  return nomePrincipal(no);
}

function subir(indice: IndiceAtlas, id: string, campo: 'parte' | 'tipo', limite: number): No[] {
  const trilha: No[] = [];
  const vistos = new Set<string>([id]);
  let atual = noDe(indice, id)?.[campo] ?? null;
  while (atual !== null && !vistos.has(atual) && trilha.length < limite) {
    const no = noDe(indice, atual);
    if (!no) break;
    trilha.push(no);
    vistos.add(atual);
    atual = no[campo];
  }
  return trilha;
}

/**
 * "Parte de": do nó que contém ao mais amplo. A raiz ("corpo humano") fica fora: contém tudo
 * e não ajuda a navegar.
 */
export function trilhaDePartes(indice: IndiceAtlas, id: string): No[] {
  const trilha = subir(indice, id, 'parte', TETO_PASSOS);
  const ultimo = trilha[trilha.length - 1];
  return ultimo && ultimo.parte === null ? trilha.slice(0, -1) : trilha;
}

/** "Tipo": da classe mais próxima à mais geral, até `niveis`. */
export function trilhaDeTipos(indice: IndiceAtlas, id: string, niveis = 3): No[] {
  return subir(indice, id, 'tipo', Math.max(1, niveis));
}

/** Filhos diretos de um nó: o que ele contém e, para uma classe, os seus exemplares. */
export function filhosDe(indice: IndiceAtlas, id: string): { partes: readonly No[]; tipos: readonly No[] } {
  return { partes: indice.partes.get(id) ?? [], tipos: indice.tipos.get(id) ?? [] };
}

/**
 * Estruturas (com malha) alcançadas a partir de um nó: ele mesmo, se for estrutura, e tudo o que
 * desce dele por "contém" e por "tipo". É o que acende no modelo quando o nó é escolhido.
 */
export function estruturasDe(indice: IndiceAtlas, id: string): ReadonlySet<string> {
  const guardado = indice.alcance.get(id);
  if (guardado) return guardado;
  const achadas = new Set<string>();
  const vistos = new Set<string>();
  const fila = [id];
  while (fila.length > 0) {
    const atual = fila.pop();
    if (atual === undefined || vistos.has(atual)) continue;
    vistos.add(atual);
    if (indice.porId.has(atual)) achadas.add(atual);
    for (const filho of indice.partes.get(atual) ?? []) fila.push(filho.id);
    for (const filho of indice.tipos.get(atual) ?? []) fila.push(filho.id);
  }
  indice.alcance.set(id, achadas);
  return achadas;
}

/**
 * Busca por todas as palavras digitadas, sem acento, em português (nome e apelidos), latim e
 * inglês. Estruturas primeiro; conceitos (regiões e classes) entram quando levam a alguma
 * estrutura. Ordem: nome que começa pelo texto, depois palavra que começa por ele, depois o
 * resto; em cada faixa, o nome mais curto primeiro. Sem expressão regular vinda do usuário.
 */
export function buscar(indice: IndiceAtlas, consulta: string, limite = 12): No[] {
  const palavras = normalizarBusca(consulta).split(' ').filter(Boolean).slice(0, 8);
  if (palavras.length === 0) return [];
  const inteira = palavras.join(' ');
  const achados: { no: No; faixa: number; tamanho: number }[] = [];
  const avaliar = (no: No, desconto: number): void => {
    if (!palavras.every((palavra) => no.chave.includes(palavra))) return;
    const nome = normalizarBusca(nomePrincipal(no));
    const faixa = nome.startsWith(inteira) ? 0 : nome.split(' ').some((p) => p.startsWith(palavras[0] ?? '')) ? 1 : 2;
    achados.push({ no, faixa: faixa + desconto, tamanho: nome.length });
  };
  for (const estrutura of indice.estruturas) avaliar(estrutura, 0);
  for (const conceito of indice.conceitos.values()) {
    // Conceito sem nome em português fica fora da busca: o inglês de uma classe não ajuda.
    if (conceito.pt !== null && estruturasDe(indice, conceito.id).size > 0) avaliar(conceito, 0.5);
  }
  achados.sort((a, b) => a.faixa - b.faixa || a.tamanho - b.tamanho || a.no.id.localeCompare(b.no.id));
  return achados.slice(0, Math.max(1, limite)).map((a) => a.no);
}

/** O que o associado escolheu ver: sistemas ligados, estruturas ocultas e o conjunto isolado. */
export interface Visao {
  sistemas: ReadonlySet<string>;
  ocultas: ReadonlySet<string>;
  /** Com um conjunto isolado, só ele aparece (de qualquer sistema). */
  isoladas: ReadonlySet<string> | null;
}

export function estruturaVisivel(estrutura: Estrutura, visao: Visao): boolean {
  if (visao.isoladas !== null) return visao.isoladas.has(estrutura.id);
  return visao.sistemas.has(estrutura.sistema) && !visao.ocultas.has(estrutura.id);
}

/** Conjunto novo com o item incluído ou retirado (os estados do React não são mutados). */
export function alternar<T>(conjunto: ReadonlySet<T>, item: T, incluir: boolean): Set<T> {
  const novo = new Set(conjunto);
  if (incluir) novo.add(item);
  else novo.delete(item);
  return novo;
}
