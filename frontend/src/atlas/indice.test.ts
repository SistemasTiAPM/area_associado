import { describe, expect, it } from 'vitest';
import { ErroAtlas } from './dados';
import { INDICE_BRUTO, SISTEMAS, TERMOS_BRUTO } from '../test/atlas';
import {
  alternar,
  buscar,
  estruturaVisivel,
  montarIndice,
  nomeCompleto,
  nomePrincipal,
  normalizarBusca,
} from './indice';

const sistemas = new Set<string>(SISTEMAS);
const indice = () => montarIndice(INDICE_BRUTO, TERMOS_BRUTO, sistemas);
const ids = (consulta: string) => buscar(indice(), consulta).map((e) => e.id);

describe('montarIndice', () => {
  it('junta nomes em português e latim, e separa o lado', () => {
    const femur = indice().porId.get('FMA24475');
    expect(femur).toMatchObject({ pt: 'Fêmur', la: 'Os femoris', lado: 'E', fonte: 'nome', grupo: null });
    expect(femur && nomeCompleto(femur)).toBe('Fêmur (lado esquerdo)');
  });

  it('sem nome próprio em português, mantém o inglês como título e guarda o nome do grupo', () => {
    const ramo = indice().porId.get('FMA3860');
    expect(ramo).toMatchObject({ pt: null, fonte: null, grupo: 'Ramos da artéria coronária esquerda' });
    // O inglês já diz "left": o lado não é repetido no título.
    expect(ramo && nomeCompleto(ramo)).toBe(ramo && nomePrincipal(ramo));
    expect(ramo && nomePrincipal(ramo)).toMatch(/^Diagonal branch/);
  });

  it('ordena as estruturas de cada sistema pelo nome exibido', () => {
    expect(indice().porSistema.get('esqueleto')?.map(nomeCompleto)).toEqual(['Fêmur (lado direito)', 'Fêmur (lado esquerdo)']);
  });

  it('traz os créditos exigidos pelas licenças', () => {
    const { creditos } = indice();
    expect(creditos.malhas.atribuicao).toContain('BodyParts3D');
    expect(creditos.termos).toMatchObject({ licenca: 'CC BY-SA 4.0', urlLicenca: 'https://creativecommons.org/licenses/by-sa/4.0/' });
  });

  it.each([
    ['id fora do formato', { ...INDICE_BRUTO, estruturas: [{ id: 'X1', s: 'esqueleto', en: 'Osso' }] }, TERMOS_BRUTO],
    ['id repetido', { ...INDICE_BRUTO, estruturas: [INDICE_BRUTO.estruturas[0], INDICE_BRUTO.estruturas[0]] }, TERMOS_BRUTO],
    ['sistema que o manifesto não tem', { ...INDICE_BRUTO, estruturas: [{ id: 'FMA1', s: 'musculos', en: 'Músculo' }] }, TERMOS_BRUTO],
    ['lado inválido', { ...INDICE_BRUTO, estruturas: [{ id: 'FMA1', s: 'esqueleto', en: 'Osso', l: 'X' }] }, TERMOS_BRUTO],
    ['nome longo demais', { ...INDICE_BRUTO, estruturas: [{ id: 'FMA1', s: 'esqueleto', en: 'a'.repeat(161) }] }, TERMOS_BRUTO],
    ['lista vazia', { ...INDICE_BRUTO, estruturas: [] }, TERMOS_BRUTO],
    ['versão desconhecida', { ...INDICE_BRUTO, versao: 2 }, TERMOS_BRUTO],
    ['licença dos termos fora da Creative Commons', INDICE_BRUTO, { ...TERMOS_BRUTO, url_licenca: 'https://exemplo.test/licenca' }],
    ['termos sem atribuição', INDICE_BRUTO, { ...TERMOS_BRUTO, atribuicao: [] }],
  ])('recusa o conjunto com %s', (_caso, indiceBruto, termosBruto) => {
    expect(() => montarIndice(indiceBruto, termosBruto, sistemas)).toThrow(ErroAtlas);
  });

  it('ignora fonte de nome desconhecida e nome em português fora do formato', () => {
    const termos = { ...TERMOS_BRUTO, termos: { FMA3736: { pt: 42, f: 'inventada' } } };
    expect(montarIndice(INDICE_BRUTO, termos, sistemas).porId.get('FMA3736')).toMatchObject({ pt: null, fonte: null });
  });
});

describe('buscar', () => {
  it('normaliza acento, caixa e pontuação', () => {
    expect(normalizarBusca('  Fêmur, (Esquerdo)! ')).toBe('femur esquerdo');
  });

  it('acha sem acento e em qualquer caixa', () => {
    expect(ids('FEMUR')).toEqual(['FMA24474', 'FMA24475']);
  });

  it('acha pelo latim e pelo inglês', () => {
    expect(ids('os femoris')).toHaveLength(2);
    expect(ids('ascending')).toEqual(['FMA3736']);
  });

  it('filtra pelo lado escrito em português', () => {
    expect(ids('femur direito')).toEqual(['FMA24474']);
    expect(ids('femur esquerda')).toEqual(['FMA24475']);
  });

  it('exige todas as palavras e devolve vazio para consulta em branco', () => {
    expect(ids('femur aorta')).toEqual([]);
    expect(ids('   ')).toEqual([]);
  });

  it('trata caracteres de expressão regular como texto', () => {
    expect(ids('.*')).toEqual([]);
    expect(ids('(femur')).toHaveLength(2);
  });

  it('põe primeiro o nome que começa pelo texto e respeita o limite', () => {
    expect(ids('aorta')[0]).toBe('FMA3736');
    expect(buscar(indice(), 'femur', 1)).toHaveLength(1);
  });
});

describe('visibilidade', () => {
  const femur = () => {
    const estrutura = indice().porId.get('FMA24475');
    if (!estrutura) throw new Error('fixture sem fêmur');
    return estrutura;
  };

  it('segue o sistema ligado e as estruturas ocultas', () => {
    expect(estruturaVisivel(femur(), { sistemas: new Set(['esqueleto']), ocultas: new Set(), isolada: null })).toBe(true);
    expect(estruturaVisivel(femur(), { sistemas: new Set(['arterias']), ocultas: new Set(), isolada: null })).toBe(false);
    expect(estruturaVisivel(femur(), { sistemas: new Set(['esqueleto']), ocultas: new Set(['FMA24475']), isolada: null })).toBe(false);
  });

  it('com uma estrutura isolada, só ela aparece', () => {
    const visao = { sistemas: new Set(['esqueleto', 'arterias']), ocultas: new Set<string>(), isolada: 'FMA3736' };
    expect(estruturaVisivel(femur(), visao)).toBe(false);
    expect(estruturaVisivel(femur(), { ...visao, isolada: 'FMA24475' })).toBe(true);
  });

  it('alternar devolve um conjunto novo', () => {
    const original = new Set(['a']);
    expect([...alternar(original, 'b', true)]).toEqual(['a', 'b']);
    expect([...alternar(original, 'a', false)]).toEqual([]);
    expect([...original]).toEqual(['a']);
  });
});
