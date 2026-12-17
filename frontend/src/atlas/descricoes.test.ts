import { describe, expect, it } from 'vitest';
import { ErroAtlas } from './dados';
import { montarDescricoes } from './descricoes';
import { urlExternaSegura } from '../lib/links';
import { DESCRICOES_BRUTO } from '../test/atlas';

const com = (mudanca: Record<string, unknown>) => ({ ...DESCRICOES_BRUTO, ...mudanca });

describe('montarDescricoes', () => {
  it('texto em português: parágrafos, artigo, revisão usada e histórico de autores', () => {
    const femur = montarDescricoes(DESCRICOES_BRUTO).porId.get('FMA24475');
    expect(femur).toMatchObject({
      origem: 'wikipedia-pt',
      paragrafos: ['O fêmur é o osso mais longo do corpo humano.', 'Articula-se com o quadril e com o joelho.'],
      cortado: false,
      sobre: null,
      fonte: {
        titulo: 'Fêmur',
        urlArtigo: 'https://pt.wikipedia.org/w/index.php?oldid=60000001',
        urlAutores: 'https://pt.wikipedia.org/w/index.php?curid=4321&action=history',
      },
    });
  });

  it('texto traduzido do inglês aponta para a Wikipédia em inglês e diz que foi cortado', () => {
    const aorta = montarDescricoes(DESCRICOES_BRUTO).porId.get('FMA3736');
    expect(aorta).toMatchObject({ origem: 'wikipedia-en', cortado: true });
    expect(aorta?.fonte?.urlArtigo).toBe('https://en.wikipedia.org/w/index.php?oldid=1200000001');
  });

  it('texto herdado diz de que nó ele fala', () => {
    expect(montarDescricoes(DESCRICOES_BRUTO).porId.get('FMA3860')).toMatchObject({ sobre: 'FMA3734', origem: 'wikipedia-pt' });
  });

  it('o texto revisto pela APM prevalece e não tem fonte externa', () => {
    const lido = montarDescricoes(com({ apm: { FMA24475: { t: 'Texto revisto.' } } }));
    expect(lido.porId.get('FMA24475')).toEqual({ origem: 'apm', paragrafos: ['Texto revisto.'], cortado: false, fonte: null, sobre: null });
    expect(lido.porId.get('FMA24474')?.origem).toBe('wikipedia-pt');
  });

  it('os endereços montados passam pela allowlist de links externos', () => {
    const { porId, creditos } = montarDescricoes(DESCRICOES_BRUTO);
    for (const descricao of porId.values()) {
      expect(urlExternaSegura(descricao.fonte?.urlArtigo ?? '')).not.toBeNull();
      expect(urlExternaSegura(descricao.fonte?.urlAutores ?? '')).not.toBeNull();
    }
    expect(urlExternaSegura(creditos.urlLicenca)).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
    expect(creditos).toMatchObject({ licenca: 'CC BY-SA 4.0', capturadoEm: { pt: '2026-12-16', en: '2026-12-16' } });
    expect(creditos.atribuicao).toHaveLength(2);
  });

  it('aceita introdução com lista: até 24 parágrafos (o teto do pipeline)', () => {
    const lista = Array.from({ length: 24 }, (_, i) => `Item ${i + 1}.`).join('\n');
    const lido = montarDescricoes(com({ artigos: { 'pt:1': { o: 'pt', ti: 'X', r: 1, t: lista } }, conceitos: { FMA24475: { a: 'pt:1' } } }));
    expect(lido.porId.get('FMA24475')?.paragrafos).toHaveLength(24);
  });

  it.each([
    ['versão desconhecida', com({ versao: 2 })],
    ['chave de artigo com host', com({ artigos: { 'pt.evil.test:1': { o: 'pt', ti: 'X', r: 1, t: 'Texto.' } }, conceitos: {} })],
    ['idioma fora de pt/en', com({ artigos: { 'es:1': { o: 'es', ti: 'X', r: 1, t: 'Texto.' } }, conceitos: {} })],
    ['idioma da entrada diferente do da chave', com({ artigos: { 'pt:1': { o: 'en', ti: 'X', r: 1, t: 'Texto.' } }, conceitos: {} })],
    ['revisão não numérica', com({ artigos: { 'pt:1': { o: 'pt', ti: 'X', r: '1&action=edit', t: 'Texto.' } }, conceitos: {} })],
    ['revisão negativa', com({ artigos: { 'pt:1': { o: 'pt', ti: 'X', r: -4, t: 'Texto.' } }, conceitos: {} })],
    ['texto vazio', com({ artigos: { 'pt:1': { o: 'pt', ti: 'X', r: 1, t: '  ' } }, conceitos: {} })],
    ['texto longo demais', com({ artigos: { 'pt:1': { o: 'pt', ti: 'X', r: 1, t: 'a'.repeat(2501) } }, conceitos: {} })],
    ['parágrafos demais', com({ artigos: { 'pt:1': { o: 'pt', ti: 'X', r: 1, t: Array.from({ length: 25 }, () => 'Item.').join('\n') } }, conceitos: {} })],
    ['título ausente', com({ artigos: { 'pt:1': { o: 'pt', r: 1, t: 'Texto.' } }, conceitos: {} })],
    ['conceito que aponta para artigo ausente', com({ conceitos: { FMA24475: { a: 'pt:1' } } })],
    ['conceito com id fora do formato', com({ conceitos: { 'FMA24475/../x': { a: 'pt:4321' } } })],
    ['"sobre" fora do formato', com({ conceitos: { FMA24475: { a: 'pt:4321', de: 'javascript:alert(1)' } } })],
    ['"sobre" o próprio nó', com({ conceitos: { FMA24475: { a: 'pt:4321', de: 'FMA24475' } } })],
    ['texto da APM em id inválido', com({ apm: { X1: { t: 'Texto.' } } })],
    ['licença fora da Creative Commons', com({ url_licenca: 'https://exemplo.test/licenca' })],
    ['sem atribuição', com({ atribuicao: [] })],
    ['sem a tabela de artigos', com({ artigos: undefined })],
    ['não é objeto', ['x']],
  ])('recusa o arquivo com %s', (_caso, bruto) => {
    expect(() => montarDescricoes(bruto)).toThrow(ErroAtlas);
  });
});
