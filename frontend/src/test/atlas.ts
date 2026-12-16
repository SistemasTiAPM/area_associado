/**
 * Conjunto mínimo de ativos do atlas para os testes (dois sistemas, quatro estruturas), com
 * tamanho e sha256 reais: a página confere os dois antes de usar qualquer arquivo. O resumo sai
 * do Web Crypto do ambiente de teste, o mesmo que a página usa no navegador.
 */

const codificador = new TextEncoder();

function bytesDe(valor: unknown): Uint8Array {
  return codificador.encode(`${JSON.stringify(valor)}\n`);
}

async function descrever(arquivo: string, dados: Uint8Array) {
  const resumo = new Uint8Array(await crypto.subtle.digest('SHA-256', dados.slice().buffer));
  const sha = Array.from(resumo.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  return { arquivo, sha, bytes: dados.length };
}

export const INDICE_BRUTO = {
  versao: 1,
  licenca: 'CC BY 4.0',
  atribuicao: 'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  sistemas: [
    { id: 'arterias', nome: 'Artérias', estruturas: 2 },
    { id: 'esqueleto', nome: 'Ossos e cartilagens', estruturas: 2 },
  ],
  estruturas: [
    { id: 'FMA3736', s: 'arterias', en: 'Ascending aorta' },
    { id: 'FMA3860', s: 'arterias', en: 'Diagonal branch of anterior descending branch of left coronary artery', l: 'E' },
    { id: 'FMA24475', s: 'esqueleto', en: 'Left femur', l: 'E' },
    { id: 'FMA24474', s: 'esqueleto', en: 'Right femur', l: 'D' },
  ],
};

export const TERMOS_BRUTO = {
  versao: 1,
  licenca: 'CC BY-SA 4.0',
  url_licenca: 'https://creativecommons.org/licenses/by-sa/4.0/',
  atribuicao: ['Z-Anatomy (tabela de termos TA2) — CC BY-SA 4.0', 'Wikidata — CC0'],
  alteracoes: 'Termos selecionados e associados às estruturas do BodyParts3D.',
  termos: {
    FMA3736: { pt: 'Aorta ascendente', la: 'Aorta ascendens', f: 'ponte', ta2: '4176' },
    FMA3860: { g: 'Ramos da artéria coronária esquerda' },
    FMA24475: { pt: 'Fêmur', la: 'Os femoris', f: 'nome', ta2: '1360' },
    FMA24474: { pt: 'Fêmur', la: 'Os femoris', f: 'nome', ta2: '1360' },
  },
};

export const SISTEMAS = ['arterias', 'esqueleto'] as const;

export async function fabricarAtivos() {
  const arquivos = new Map<string, Uint8Array>();
  const indice = bytesDe(INDICE_BRUTO);
  const termos = bytesDe(TERMOS_BRUTO);
  arquivos.set('indice.json', indice);
  arquivos.set('termos-pt.json', termos);
  const malha = async (sistema: string, nivel: 'leve' | 'detalhado') => {
    const nome = `${sistema}-${nivel}.glb`;
    const dados = codificador.encode(`glb:${nome}`);
    arquivos.set(nome, dados);
    return { ...(await descrever(nome, dados)), triangulos: nivel === 'leve' ? 1200 : 4800 };
  };
  const sistemas = [];
  for (const sistema of INDICE_BRUTO.sistemas) {
    sistemas.push({
      ...sistema,
      arquivos: { leve: await malha(sistema.id, 'leve'), detalhado: await malha(sistema.id, 'detalhado') },
    });
  }
  const manifesto = {
    versao: 1,
    niveis: ['leve', 'detalhado'],
    indice: await descrever('indice.json', indice),
    termos: await descrever('termos-pt.json', termos),
    sistemas,
  };
  arquivos.set('manifesto.json', bytesDe(manifesto));
  return { manifesto, arquivos };
}

/**
 * Base das URLs do atlas no ambiente de teste. Em produção o Vite troca `BASE_URL` por
 * `/static/spa/` (`base` do `vite.config.ts`); o Vitest usa `/`. O caminho real é conferido no e2e.
 */
export const BASE_ATLAS = `${import.meta.env.BASE_URL}atlas/`;

/** Resposta para uma URL de ativo do atlas, ou `undefined` se a URL não é do atlas. */
export function responderAtivo(arquivos: ReadonlyMap<string, Uint8Array>, url: string): Response | undefined {
  if (!url.startsWith(BASE_ATLAS)) return undefined;
  const achado = /^([a-z0-9.-]+)(\?v=[0-9a-f]{16})?$/.exec(url.slice(BASE_ATLAS.length));
  if (!achado?.[1]) return undefined;
  const dados = arquivos.get(achado[1]);
  if (!dados) return new Response('', { status: 404 });
  return new Response(dados.slice(), { status: 200 });
}
