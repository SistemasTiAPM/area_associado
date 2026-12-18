import { describe, expect, it, vi } from 'vitest';
import { ErroAtlas, buscarJson, buscarMalha, buscarManifesto, corpoDoManifesto, lerManifesto, urlAtivo } from './dados';
import { BASE_ATLAS, fabricarAtivos, responderAtivo } from '../test/atlas';

function simularEstaticos(arquivos: ReadonlyMap<string, Uint8Array>) {
  const pedidos: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
      pedidos.push({ url: String(entrada), init });
      return responderAtivo(arquivos, String(entrada)) ?? new Response('', { status: 404 });
    }),
  );
  return pedidos;
}

type Fabricados = Awaited<ReturnType<typeof fabricarAtivos>>;
type ManifestoBruto = Fabricados['manifesto'];
type CorpoBruto = Fabricados['corpo'];

const sinal = () => new AbortController().signal;
const codigoDe = async (promessa: Promise<unknown>) => {
  try {
    await promessa;
  } catch (falha) {
    return falha instanceof ErroAtlas ? falha.codigo : `outro:${String(falha)}`;
  }
  return 'sem_erro';
};

describe('lerManifesto', () => {
  it('aceita o manifesto do pipeline', async () => {
    const { manifesto } = await fabricarAtivos();
    const lido = lerManifesto(manifesto);
    expect(lido.corpos.map((c) => c.id)).toEqual(['m']);
    const corpo = corpoDoManifesto(lido, 'm');
    expect(corpo.sistemas.map((s) => s.id)).toEqual(['arterias', 'esqueleto']);
    expect(corpo.sistemas[0]?.arquivos.leve.arquivo).toBe('arterias-leve.glb');
    expect(corpo.descricoes.arquivo).toBe('descricoes-pt.json');
    expect(corpo.padrao).toEqual(['esqueleto']);
  });

  it('aceita os dois corpos, com os arquivos do feminino no prefixo dele', async () => {
    const { manifesto } = await fabricarAtivos();
    manifesto.corpos.push(corpoFeminino(manifesto.corpos[0]));
    const lido = lerManifesto(manifesto);
    expect(lido.corpos.map((c) => c.id)).toEqual(['m', 'f']);
    const feminino = corpoDoManifesto(lido, 'f');
    expect(feminino.indice.arquivo).toBe('indice-fem.json');
    expect(feminino.sistemas[1]?.arquivos.detalhado.arquivo).toBe('fem-esqueleto-detalhado.glb');
  });

  it('sem o corpo pedido no manifesto, devolve o masculino', async () => {
    const { manifesto } = await fabricarAtivos();
    expect(corpoDoManifesto(lerManifesto(manifesto), 'f').id).toBe('m');
  });

  it.each([
    ['caminho com diretório', (c: CorpoBruto) => { c.indice.arquivo = '../indice.json'; }],
    ['URL absoluta no arquivo', (c) => { c.termos.arquivo = 'https://exemplo.test/termos.json'; }],
    ['sha fora do formato', (c) => { c.indice.sha = 'zz'; }],
    ['tamanho zero', (c) => { c.indice.bytes = 0; }],
    ['GLB de outro sistema', (c) => { const s = c.sistemas[0]; if (s?.arquivos.leve) s.arquivos.leve.arquivo = 'esqueleto-leve.glb'; }],
    ['GLB com o prefixo de outro corpo', (c) => { const s = c.sistemas[0]; if (s?.arquivos.leve) s.arquivos.leve.arquivo = 'fem-arterias-leve.glb'; }],
    ['id de sistema inválido', (c) => { const s = c.sistemas[0]; if (s) s.id = 'Artérias'; }],
    ['sistema repetido', (c) => { const s = c.sistemas[0]; if (s) c.sistemas.push(s); }],
    ['sem o arquivo de textos', (c) => { delete (c as { descricoes?: unknown }).descricoes; }],
    ['arquivo de textos fora da pasta', (c) => { c.descricoes.arquivo = 'textos/descricoes.json'; }],
    ['nenhum sistema', (c) => { c.sistemas.length = 0; }],
    ['corpo desconhecido', (c) => { c.id = 'x'; }],
    ['sistema ligado ao abrir que o corpo não tem', (c) => { c.padrao = ['musculos']; }],
    ['nenhum sistema ligado ao abrir', (c) => { c.padrao = []; }],
    ['sistema ligado ao abrir repetido', (c) => { c.padrao = ['esqueleto', 'esqueleto']; }],
    ['o mesmo arquivo em dois papéis', (c) => { c.termos = { ...c.indice }; }],
  ] as [string, (c: CorpoBruto) => void][])('recusa %s', async (_caso, estragar) => {
    const { manifesto, corpo } = await fabricarAtivos();
    estragar(corpo);
    expect(() => lerManifesto(manifesto)).toThrow(ErroAtlas);
  });

  it.each([
    ['versão anterior (sem corpos)', (m: ManifestoBruto) => { m.versao = 2; }],
    ['nenhum corpo', (m) => { m.corpos.length = 0; }],
    ['corpo repetido', (m) => { const c = m.corpos[0]; if (c) m.corpos.push(c); }],
    ['só o corpo feminino', (m) => { m.corpos = [corpoFeminino(m.corpos[0])]; }],
    ['feminino usando arquivo do masculino', (m) => { const f = corpoFeminino(m.corpos[0]); f.indice = { ...(m.corpos[0] as CorpoBruto).indice }; m.corpos.push(f); }],
    ['feminino com malha sem o prefixo', (m) => {
      const f = corpoFeminino(m.corpos[0]);
      const s = f.sistemas[0];
      if (s) s.arquivos.leve.arquivo = 'arterias-leve.glb';
      m.corpos.push(f);
    }],
  ] as [string, (m: ManifestoBruto) => void][])('recusa %s', async (_caso, estragar) => {
    const { manifesto } = await fabricarAtivos();
    estragar(manifesto);
    expect(() => lerManifesto(manifesto)).toThrow(ErroAtlas);
  });
});

/** Entrada do corpo feminino feita a partir da do masculino: mesmos sistemas, arquivos com o nome dele. */
function corpoFeminino(base: CorpoBruto | undefined): CorpoBruto {
  if (!base) throw new Error('fixture sem corpo');
  const copia = structuredClone(base);
  copia.id = 'f';
  copia.indice.arquivo = 'indice-fem.json';
  copia.termos.arquivo = 'termos-pt-fem.json';
  copia.descricoes.arquivo = 'descricoes-pt-fem.json';
  for (const sistema of copia.sistemas) {
    sistema.arquivos.leve.arquivo = `fem-${sistema.id}-leve.glb`;
    sistema.arquivos.detalhado.arquivo = `fem-${sistema.id}-detalhado.glb`;
  }
  return copia;
}

describe('download dos ativos', () => {
  it('monta a URL na própria origem, com a versão na query', () => {
    expect(BASE_ATLAS.startsWith('/')).toBe(true);
    expect(BASE_ATLAS.startsWith('//')).toBe(false);
    expect(urlAtivo({ arquivo: 'esqueleto-leve.glb', sha: '0123456789abcdef', bytes: 10 })).toBe(
      `${BASE_ATLAS}esqueleto-leve.glb?v=0123456789abcdef`,
    );
  });

  it('pede sem cookie, sem seguir redirecionamento e revalidando o manifesto', async () => {
    const { arquivos } = await fabricarAtivos();
    const pedidos = simularEstaticos(arquivos);
    const corpo = corpoDoManifesto(await buscarManifesto(sinal()), 'm');
    await buscarJson(corpo.indice, sinal());
    expect(pedidos[0]).toMatchObject({ url: `${BASE_ATLAS}manifesto.json`, init: { credentials: 'omit', redirect: 'error', cache: 'no-cache' } });
    expect(pedidos[1]?.url).toBe(urlAtivo(corpo.indice));
    expect(pedidos[1]?.init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'default' });
  });

  it('devolve os bytes da malha quando tamanho e resumo conferem', async () => {
    const { arquivos, manifesto } = await fabricarAtivos();
    simularEstaticos(arquivos);
    const malha = corpoDoManifesto(lerManifesto(manifesto), 'm').sistemas[1]?.arquivos.leve;
    if (!malha) throw new Error('fixture sem malha');
    const dados = await buscarMalha(malha, sinal());
    expect(new TextDecoder().decode(dados)).toBe('glb:esqueleto-leve.glb');
  });

  it('recusa arquivo com tamanho diferente do manifesto', async () => {
    const { arquivos, manifesto } = await fabricarAtivos();
    arquivos.set('esqueleto-leve.glb', new TextEncoder().encode('truncado'));
    simularEstaticos(arquivos);
    const malha = corpoDoManifesto(lerManifesto(manifesto), 'm').sistemas[1]?.arquivos.leve;
    if (!malha) throw new Error('fixture sem malha');
    expect(await codigoDe(buscarMalha(malha, sinal()))).toBe('integridade');
  });

  it('recusa arquivo de mesmo tamanho e conteúdo diferente', async () => {
    const { arquivos, manifesto } = await fabricarAtivos();
    arquivos.set('esqueleto-leve.glb', new TextEncoder().encode('glb:esqueleto-LEVE.glb'));
    simularEstaticos(arquivos);
    const malha = corpoDoManifesto(lerManifesto(manifesto), 'm').sistemas[1]?.arquivos.leve;
    if (!malha) throw new Error('fixture sem malha');
    expect(await codigoDe(buscarMalha(malha, sinal()))).toBe('integridade');
  });

  it('distingue ausente, falha de rede e JSON inválido', async () => {
    const { arquivos } = await fabricarAtivos();
    arquivos.delete('manifesto.json');
    simularEstaticos(arquivos);
    expect(await codigoDe(buscarManifesto(sinal()))).toBe('ausente');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    expect(await codigoDe(buscarManifesto(sinal()))).toBe('rede');

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await codigoDe(buscarManifesto(sinal()))).toBe('rede');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })));
    expect(await codigoDe(buscarManifesto(sinal()))).toBe('dados_invalidos');
  });

  it('repassa o cancelamento sem transformá-lo em erro do atlas', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('cancelado', 'AbortError'); }));
    await expect(buscarManifesto(sinal())).rejects.toMatchObject({ name: 'AbortError' });
  });
});
