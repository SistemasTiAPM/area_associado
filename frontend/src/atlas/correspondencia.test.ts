import { describe, expect, it } from 'vitest';
import { destinoDaTroca } from './correspondencia';
import type { CorpoAtlas, IdCorpo } from './dados';
import { montarIndice } from './indice';
import { INDICE_BRUTO, INDICE_FEM_BRUTO, TERMOS_BRUTO, TERMOS_FEM_BRUTO } from '../test/atlas';

const ARQUIVO = { arquivo: 'x.json', sha: '0'.repeat(16), bytes: 1 };
const MALHA = { ...ARQUIVO, triangulos: 1 };

function corpo(id: IdCorpo, sistemas: readonly string[], padrao: readonly string[]): CorpoAtlas {
  return {
    id,
    indice: ARQUIVO,
    termos: ARQUIVO,
    descricoes: ARQUIVO,
    padrao,
    sistemas: sistemas.map((sistema) => ({ id: sistema, nome: sistema, estruturas: 1, arquivos: { leve: MALHA, detalhado: MALHA } })),
  };
}

// Os sistemas de verdade dos dois corpos, na ordem do manifesto publicado.
const MASCULINO = corpo(
  'm',
  ['arterias', 'veias', 'coracao', 'esqueleto', 'musculos', 'nervoso', 'respiratorio', 'digestorio', 'urogenital', 'sentidos', 'glandulas', 'pele', 'outros'],
  ['esqueleto'],
);
const FEMININO = corpo(
  'f',
  ['esqueleto', 'reprodutor', 'mama', 'urinario', 'digestorio', 'respiratorio', 'coracao', 'vasos', 'nervoso', 'sentidos', 'linfatico', 'joelho', 'pele', 'placenta'],
  ['esqueleto', 'reprodutor', 'mama'],
);

const indiceMasculino = montarIndice(INDICE_BRUTO, TERMOS_BRUTO, new Set(['arterias', 'esqueleto']));
const indiceFeminino = montarIndice(INDICE_FEM_BRUTO, TERMOS_FEM_BRUTO, new Set(['esqueleto', 'reprodutor', 'placenta']));

describe('troca de corpo no atlas: o que acompanha (ADR-0032)', () => {
  it('quem não mexeu em nada abre o outro corpo no padrão dele, ou como o deixou nesta visita', () => {
    const base = { origem: MASCULINO, destino: FEMININO, aqui: { no: null, sistemas: null }, indiceDestino: null };
    expect(destinoDaTroca({ ...base, lembrados: null })).toEqual({ no: null, sistemas: null, semPar: [], perdeuNo: false });
    expect(destinoDaTroca({ ...base, lembrados: ['mama', 'inventado'] }).sistemas).toEqual(['mama']);
  });

  it('do masculino para o feminino: cada sistema ligado liga o correspondente', () => {
    const levado = destinoDaTroca({
      origem: MASCULINO,
      destino: FEMININO,
      aqui: { no: null, sistemas: ['arterias', 'esqueleto', 'urogenital', 'glandulas'] },
      lembrados: null,
      indiceDestino: null,
    });
    // `mama` não tem correspondente no masculino: na primeira vez, vale o padrão do feminino.
    expect(levado.sistemas).toEqual(['esqueleto', 'reprodutor', 'mama', 'urinario', 'vasos', 'linfatico', 'joelho']);
    expect(levado.semPar).toEqual([]);
  });

  it('sistema que o destino não tem é dito, não some em silêncio', () => {
    const levado = destinoDaTroca({
      origem: MASCULINO,
      destino: FEMININO,
      aqui: { no: null, sistemas: ['musculos', 'coracao', 'outros'] },
      lembrados: null,
      indiceDestino: null,
    });
    expect(levado.semPar).toEqual(['musculos', 'outros']);
    expect(levado.sistemas).toEqual(['mama', 'coracao']);
  });

  it('corpo inteiro ligado: a ida liga tudo o que corresponde e a volta devolve o que só o masculino tem', () => {
    const todos = MASCULINO.sistemas.map((sistema) => sistema.id);
    const ida = destinoDaTroca({ origem: MASCULINO, destino: FEMININO, aqui: { no: null, sistemas: todos }, lembrados: null, indiceDestino: null });
    // Tudo menos a placenta (só o feminino tem e não está no padrão).
    expect(ida.sistemas).toEqual(FEMININO.sistemas.map((sistema) => sistema.id).filter((id) => id !== 'placenta'));
    const volta = destinoDaTroca({
      origem: FEMININO,
      destino: MASCULINO,
      aqui: { no: null, sistemas: ida.sistemas },
      lembrados: todos,
      indiceDestino: null,
    });
    expect(volta.sistemas).toEqual(todos);
    expect(volta.semPar).toEqual(['mama']);
  });

  it('o que só um corpo tem volta como estava na última vez, não como está o outro corpo agora', () => {
    const volta = destinoDaTroca({
      origem: FEMININO,
      destino: MASCULINO,
      aqui: { no: null, sistemas: ['vasos', 'joelho', 'placenta'] },
      lembrados: ['esqueleto', 'coracao'],
      indiceDestino: null,
    });
    // Músculos e outros estavam desligados na última vez; o coração segue o estado atual (desligado).
    expect(volta.sistemas).toEqual(['arterias', 'veias', 'esqueleto']);
    expect(volta.semPar).toEqual(['placenta']);
  });

  it('todos os sistemas desligados continuam desligados, fora o que só o destino tem', () => {
    const levado = destinoDaTroca({ origem: FEMININO, destino: MASCULINO, aqui: { no: null, sistemas: [] }, lembrados: null, indiceDestino: null });
    expect(levado.sistemas).toEqual([]);
  });

  it('estrutura que existe nos dois corpos continua aberta, com o sistema dela ligado', () => {
    const levado = destinoDaTroca({
      origem: MASCULINO,
      destino: corpo('f', ['esqueleto', 'reprodutor', 'placenta'], ['reprodutor']),
      aqui: { no: 'FMA16202', sistemas: ['arterias'] },
      lembrados: null,
      indiceDestino: indiceFeminino,
    });
    // O sistema genital tem correspondente no masculino (urinário e genital), que está desligado:
    // segue desligado. Os ossos ligam por causa da estrutura que acompanhou.
    expect(levado).toEqual({ no: 'FMA16202', sistemas: ['esqueleto'], semPar: ['arterias'], perdeuNo: false });
  });

  it('grupo que existe nos dois continua aberto sem ligar sistema nenhum por conta própria', () => {
    const levado = destinoDaTroca({
      origem: corpo('f', ['esqueleto', 'reprodutor', 'placenta'], ['reprodutor']),
      destino: corpo('m', ['arterias', 'esqueleto'], ['esqueleto']),
      aqui: { no: 'FMA20394', sistemas: ['placenta'] },
      lembrados: null,
      indiceDestino: indiceMasculino,
    });
    expect(levado).toEqual({ no: 'FMA20394', sistemas: [], semPar: ['placenta'], perdeuNo: false });
  });

  it('estrutura que o outro corpo não tem, ou índice que não veio: a seleção não acompanha', () => {
    const base = { origem: MASCULINO, destino: FEMININO, aqui: { no: 'FMA24475', sistemas: null }, lembrados: null };
    const semEla = destinoDaTroca({ ...base, indiceDestino: indiceFeminino });
    expect(semEla.no).toBeNull();
    expect(semEla.perdeuNo).toBe(true);
    // Com a estrutura aberta e sem sistemas no endereço, valem os do padrão da origem.
    expect(semEla.sistemas).toEqual(['esqueleto', 'mama', 'joelho']);
    expect(destinoDaTroca({ ...base, indiceDestino: null })).toMatchObject({ no: null, perdeuNo: true });
  });

  it('sistema fora da tabela: vale o de mesmo identificador, se o destino tiver', () => {
    const levado = destinoDaTroca({
      origem: corpo('m', ['esqueleto', 'novo', 'avulso'], ['esqueleto']),
      destino: corpo('f', ['esqueleto', 'novo'], ['esqueleto']),
      aqui: { no: null, sistemas: ['novo', 'avulso'] },
      lembrados: null,
      indiceDestino: null,
    });
    expect(levado).toMatchObject({ sistemas: ['novo'], semPar: ['avulso'] });
  });
});
