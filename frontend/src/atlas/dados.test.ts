import { describe, expect, it, vi } from 'vitest';
import { ErroAtlas, buscarJson, buscarMalha, buscarManifesto, lerManifesto, urlAtivo } from './dados';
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

type ManifestoBruto = Awaited<ReturnType<typeof fabricarAtivos>>['manifesto'];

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
    expect(lido.sistemas.map((s) => s.id)).toEqual(['arterias', 'esqueleto']);
    expect(lido.sistemas[0]?.arquivos.leve.arquivo).toBe('arterias-leve.glb');
    expect(lido.descricoes.arquivo).toBe('descricoes-pt.json');
  });

  it.each([
    ['caminho com diretório', (m: ManifestoBruto) => { m.indice.arquivo = '../indice.json'; }],
    ['URL absoluta no arquivo', (m) => { m.termos.arquivo = 'https://exemplo.test/termos.json'; }],
    ['sha fora do formato', (m) => { m.indice.sha = 'zz'; }],
    ['tamanho zero', (m) => { m.indice.bytes = 0; }],
    ['GLB de outro sistema', (m) => { const s = m.sistemas[0]; if (s?.arquivos.leve) s.arquivos.leve.arquivo = 'esqueleto-leve.glb'; }],
    ['id de sistema inválido', (m) => { const s = m.sistemas[0]; if (s) s.id = 'Artérias'; }],
    ['sistema repetido', (m) => { const s = m.sistemas[0]; if (s) m.sistemas.push(s); }],
    ['versão anterior', (m) => { m.versao = 1; }],
    ['sem o arquivo de textos', (m) => { delete (m as { descricoes?: unknown }).descricoes; }],
    ['arquivo de textos fora da pasta', (m) => { m.descricoes.arquivo = 'textos/descricoes.json'; }],
    ['nenhum sistema', (m) => { m.sistemas.length = 0; }],
  ] as [string, (m: ManifestoBruto) => void][])('recusa %s', async (_caso, estragar) => {
    const { manifesto } = await fabricarAtivos();
    estragar(manifesto);
    expect(() => lerManifesto(manifesto)).toThrow(ErroAtlas);
  });
});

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
    const manifesto = await buscarManifesto(sinal());
    await buscarJson(manifesto.indice, sinal());
    expect(pedidos[0]).toMatchObject({ url: `${BASE_ATLAS}manifesto.json`, init: { credentials: 'omit', redirect: 'error', cache: 'no-cache' } });
    expect(pedidos[1]?.url).toBe(urlAtivo(manifesto.indice));
    expect(pedidos[1]?.init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'default' });
  });

  it('devolve os bytes da malha quando tamanho e resumo conferem', async () => {
    const { arquivos, manifesto } = await fabricarAtivos();
    simularEstaticos(arquivos);
    const malha = lerManifesto(manifesto).sistemas[1]?.arquivos.leve;
    if (!malha) throw new Error('fixture sem malha');
    const dados = await buscarMalha(malha, sinal());
    expect(new TextDecoder().decode(dados)).toBe('glb:esqueleto-leve.glb');
  });

  it('recusa arquivo com tamanho diferente do manifesto', async () => {
    const { arquivos, manifesto } = await fabricarAtivos();
    arquivos.set('esqueleto-leve.glb', new TextEncoder().encode('truncado'));
    simularEstaticos(arquivos);
    const malha = lerManifesto(manifesto).sistemas[1]?.arquivos.leve;
    if (!malha) throw new Error('fixture sem malha');
    expect(await codigoDe(buscarMalha(malha, sinal()))).toBe('integridade');
  });

  it('recusa arquivo de mesmo tamanho e conteúdo diferente', async () => {
    const { arquivos, manifesto } = await fabricarAtivos();
    arquivos.set('esqueleto-leve.glb', new TextEncoder().encode('glb:esqueleto-LEVE.glb'));
    simularEstaticos(arquivos);
    const malha = lerManifesto(manifesto).sistemas[1]?.arquivos.leve;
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
