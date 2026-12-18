/**
 * Conjunto mínimo de ativos do atlas para os testes (dois sistemas, quatro estruturas, seis
 * conceitos de navegação e três textos), com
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
  versao: 2,
  licenca: 'CC BY 4.0',
  atribuicao: 'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
  sistemas: [
    { id: 'arterias', nome: 'Artérias', estruturas: 2 },
    { id: 'esqueleto', nome: 'Ossos e cartilagens', estruturas: 2 },
  ],
  estruturas: [
    { id: 'FMA3736', s: 'arterias', en: 'Ascending aorta', p: 'FMA3734', t: 'FMA50720' },
    { id: 'FMA3860', s: 'arterias', en: 'Diagonal branch of anterior descending branch of left coronary artery', l: 'E', t: 'FMA66464' },
    { id: 'FMA24475', s: 'esqueleto', en: 'Left femur', l: 'E', p: 'FMA24980', t: 'FMA7474' },
    { id: 'FMA24474', s: 'esqueleto', en: 'Right femur', l: 'D', p: 'FMA7184', t: 'FMA7474' },
  ],
  // Regiões ("parte de") e classes ("tipo"): não têm malha, só agrupam.
  conceitos: [
    { id: 'FMA20394', en: 'Human body' },
    { id: 'FMA7184', en: 'Lower limb', p: 'FMA20394' },
    { id: 'FMA24980', en: 'Left free lower limb', p: 'FMA7184' },
    { id: 'FMA3734', en: 'Aorta', p: 'FMA20394', t: 'FMA50720' },
    { id: 'FMA7474', en: 'Long bone', t: 'FMA5018' },
    { id: 'FMA5018', en: 'Bone organ' },
    { id: 'FMA50720', en: 'Artery' },
    { id: 'FMA66464', en: 'Branch of coronary artery' },
  ],
};

export const TERMOS_BRUTO = {
  versao: 2,
  licenca: 'CC BY-SA 4.0',
  url_licenca: 'https://creativecommons.org/licenses/by-sa/4.0/',
  atribuicao: ['Z-Anatomy (tabela de termos TA2) — CC BY-SA 4.0', 'Wikidata — CC0'],
  alteracoes: 'Termos selecionados e associados às estruturas do BodyParts3D.',
  termos: {
    FMA3736: { pt: 'Aorta ascendente', la: 'Aorta ascendens', f: 'ponte', ta2: '4176' },
    FMA3860: { g: 'Ramos da artéria coronária esquerda' },
    FMA24475: { pt: 'Fêmur', la: 'Os femoris', f: 'nome', ta2: '1360', ap: ['Osso da coxa'] },
    FMA24474: { pt: 'Fêmur', la: 'Os femoris', f: 'nome', ta2: '1360', ap: ['Osso da coxa'] },
    FMA20394: { pt: 'Corpo humano', f: 'wikidata' },
    FMA7184: { pt: 'Membro inferior', la: 'Membrum inferius', f: 'ponte', ta2: '147' },
    FMA3734: { pt: 'Aorta', la: 'Aorta', f: 'ponte', ta2: '4175' },
    FMA7474: { pt: 'Osso longo', la: 'Os longum', f: 'nome', ta2: '380' },
    FMA5018: { pt: 'Osso', f: 'wikidata' },
    FMA50720: { pt: 'Artéria', la: 'Arteria', f: 'ponte', ta2: '3900' },
  },
};

/** Textos descritivos (`descricoes-pt.json`): um artigo em português, um em inglês traduzido e um herdado do grupo. */
export const DESCRICOES_BRUTO = {
  versao: 1,
  licenca: 'CC BY-SA 4.0',
  url_licenca: 'https://creativecommons.org/licenses/by-sa/4.0/',
  atribuicao: [
    'Wikipédia em português (introdução dos artigos indicados em cada texto) — CC BY-SA 4.0',
    'Wikipédia em inglês (introdução dos artigos indicados, traduzida automaticamente para o português) — CC BY-SA 4.0',
  ],
  alteracoes: 'Só a introdução de cada artigo, cortada em fim de frase; os artigos em inglês foram traduzidos automaticamente.',
  capturado_em: { pt: '2026-12-16', en: '2026-12-16' },
  artigos: {
    'pt:4321': { o: 'pt', ti: 'Fêmur', r: 60000001, t: 'O fêmur é o osso mais longo do corpo humano.\nArticula-se com o quadril e com o joelho.' },
    'pt:999': { o: 'pt', ti: 'Aorta', r: 60000002, t: 'A aorta é a maior artéria do corpo humano.' },
    'en:777': { o: 'en', ti: 'Ascending aorta', r: 1200000001, t: 'A aorta ascendente é a primeira porção da aorta.', c: 1 },
  },
  conceitos: {
    FMA24475: { a: 'pt:4321' },
    FMA24474: { a: 'pt:4321' },
    FMA3734: { a: 'pt:999' },
    FMA3736: { a: 'en:777' },
    FMA3860: { a: 'pt:999', de: 'FMA3734' },
  },
  apm: {},
};

export const SISTEMAS = ['arterias', 'esqueleto'] as const;

/**
 * Corpo feminino (ADR-0031), no formato que o pipeline grava para o conjunto do HuBMAP:
 * identificadores FMA e UBERON, sem "tipo", nome traduzido do inglês marcado como `traducao`.
 */
export const INDICE_FEM_BRUTO = {
  versao: 2,
  licenca: 'CC BY 4.0',
  atribuicao:
    'Browne, K.; Schlehlein, H. 2026. 3D Reference Organ Set for Female, v1.10. HuBMAP. https://doi.org/10.48539/HBM637.DWBM.744 — CC BY 4.0',
  sistemas: [
    { id: 'esqueleto', nome: 'Ossos e articulações', estruturas: 1 },
    { id: 'reprodutor', nome: 'Sistema genital', estruturas: 2 },
    { id: 'placenta', nome: 'Placenta e cordão', estruturas: 1 },
  ],
  estruturas: [
    { id: 'FMA16202', s: 'esqueleto', en: 'Sacrum', p: 'FMA20394' },
    { id: 'UBERON0000995', s: 'reprodutor', en: 'Uterus', p: 'UBERON0000474' },
    { id: 'FMA7214', s: 'reprodutor', en: 'Left ovary', p: 'UBERON0000474' },
    { id: 'UBERON0001987', s: 'placenta', en: 'Placenta', p: 'FMA20394' },
  ],
  // A raiz é a mesma do masculino ("corpo humano"): o pipeline pendura nela o que não tem grupo acima.
  conceitos: [
    { id: 'FMA20394', en: 'Human body' },
    { id: 'UBERON0000474', en: 'Female reproductive system', p: 'FMA20394' },
  ],
};

export const TERMOS_FEM_BRUTO = {
  versao: 2,
  licenca: 'CC BY-SA 4.0',
  url_licenca: 'https://creativecommons.org/licenses/by-sa/4.0/',
  atribuicao: ['Z-Anatomy (tabela de termos TA2) — CC BY-SA 4.0', 'Wikidata — CC0', 'Tradução da APM dos rótulos em inglês do HuBMAP'],
  alteracoes: 'Termos selecionados e associados às estruturas do conjunto do HuBMAP.',
  termos: {
    FMA16202: { pt: 'Sacro', la: 'Os sacrum', f: 'nome', ta2: '1071' },
    UBERON0000995: { pt: 'Útero', la: 'Uterus', f: 'ponte', ta2: '3500' },
    FMA7214: { pt: 'Ovário esquerdo', f: 'traducao' },
    UBERON0001987: { pt: 'Placenta', f: 'wikidata' },
    UBERON0000474: { pt: 'Sistema genital feminino', f: 'traducao' },
    FMA20394: { pt: 'Corpo humano', f: 'wikidata' },
  },
};

export const DESCRICOES_FEM_BRUTO = {
  ...DESCRICOES_BRUTO,
  artigos: { 'pt:5000': { o: 'pt', ti: 'Útero', r: 60000009, t: 'O útero é um órgão muscular oco.' } },
  conceitos: { UBERON0000995: { a: 'pt:5000' } },
};

export const SISTEMAS_FEM = ['esqueleto', 'reprodutor', 'placenta'] as const;

/**
 * `feminino: true` acrescenta o segundo corpo ao manifesto (ADR-0031). Sem a opção a fixture
 * só tem o masculino, e a página não mostra o seletor de corpo.
 */
export async function fabricarAtivos(opcoes: { textoDoFemur?: string; feminino?: boolean } = {}) {
  const arquivos = new Map<string, Uint8Array>();
  const indice = bytesDe(INDICE_BRUTO);
  const termos = bytesDe(TERMOS_BRUTO);
  const textos =
    opcoes.textoDoFemur === undefined
      ? DESCRICOES_BRUTO
      : {
          ...DESCRICOES_BRUTO,
          artigos: { ...DESCRICOES_BRUTO.artigos, 'pt:4321': { ...DESCRICOES_BRUTO.artigos['pt:4321'], t: opcoes.textoDoFemur } },
        };
  const descricoes = bytesDe(textos);
  arquivos.set('indice.json', indice);
  arquivos.set('termos-pt.json', termos);
  arquivos.set('descricoes-pt.json', descricoes);
  const malha = async (sistema: string, nivel: 'leve' | 'detalhado', prefixo = '') => {
    const nome = `${prefixo}${sistema}-${nivel}.glb`;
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
  // Manifesto versão 3 (ADR-0031): uma entrada por corpo.
  const corpo = {
    id: 'm',
    indice: await descrever('indice.json', indice),
    termos: await descrever('termos-pt.json', termos),
    descricoes: await descrever('descricoes-pt.json', descricoes),
    padrao: ['esqueleto'],
    sistemas,
  };
  const corpos = [corpo];
  let feminino: typeof corpo | undefined;
  if (opcoes.feminino) {
    const indiceFem = bytesDe(INDICE_FEM_BRUTO);
    const termosFem = bytesDe(TERMOS_FEM_BRUTO);
    const descricoesFem = bytesDe(DESCRICOES_FEM_BRUTO);
    arquivos.set('indice-fem.json', indiceFem);
    arquivos.set('termos-pt-fem.json', termosFem);
    arquivos.set('descricoes-pt-fem.json', descricoesFem);
    const sistemasFem = [];
    for (const sistema of INDICE_FEM_BRUTO.sistemas) {
      sistemasFem.push({
        ...sistema,
        arquivos: { leve: await malha(sistema.id, 'leve', 'fem-'), detalhado: await malha(sistema.id, 'detalhado', 'fem-') },
      });
    }
    feminino = {
      id: 'f',
      indice: await descrever('indice-fem.json', indiceFem),
      termos: await descrever('termos-pt-fem.json', termosFem),
      descricoes: await descrever('descricoes-pt-fem.json', descricoesFem),
      padrao: ['esqueleto', 'reprodutor'],
      sistemas: sistemasFem,
    };
    corpos.push(feminino);
  }
  const manifesto = { versao: 3, niveis: ['leve', 'detalhado'], corpos };
  arquivos.set('manifesto.json', bytesDe(manifesto));
  return { manifesto, corpo, feminino, arquivos };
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
