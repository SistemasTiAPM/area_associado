import { describe, expect, it } from 'vitest';
import { MEDICOES_POR_VISITA_MAX, cabeMedicao, qpsDesde } from './medicao';

const enviada = { triangulosMil: 757, perdas: 0, ms: 3000, quadros: 180 };

describe('medição do atlas: quando sai outra na mesma visita', () => {
  it('a primeira sai sempre, com arrasto ou ao sair', () => {
    expect(cabeMedicao(null, 0, { triangulosMil: 0, perdas: 0 }, false)).toBe(true);
    expect(cabeMedicao(null, 0, { triangulosMil: 317, perdas: 0 }, true)).toBe(true);
  });

  it('depois da primeira, o arrasto não manda outra, mesmo com mais carga', () => {
    expect(cabeMedicao(enviada, 1, { triangulosMil: 1400, perdas: 0 }, false)).toBe(false);
  });

  it('ao sair, só com mais triângulos ou com perda de contexto ainda não contada', () => {
    expect(cabeMedicao(enviada, 1, { triangulosMil: 757, perdas: 0 }, true)).toBe(false);
    expect(cabeMedicao(enviada, 1, { triangulosMil: 600, perdas: 0 }, true)).toBe(false);
    expect(cabeMedicao(enviada, 1, { triangulosMil: 1400, perdas: 0 }, true)).toBe(true);
    // Perdeu o contexto e reabriu no leve: menos triângulos, mas é justamente o que interessa saber.
    expect(cabeMedicao(enviada, 1, { triangulosMil: 300, perdas: 1 }, true)).toBe(true);
  });

  it('respeita o teto por visita', () => {
    expect(cabeMedicao(enviada, MEDICOES_POR_VISITA_MAX - 1, { triangulosMil: 1400, perdas: 0 }, true)).toBe(true);
    expect(cabeMedicao(enviada, MEDICOES_POR_VISITA_MAX, { triangulosMil: 1400, perdas: 0 }, true)).toBe(false);
  });
});

describe('medição do atlas: fluidez do trecho', () => {
  it('sem medição anterior, vale o acumulado', () => {
    expect(qpsDesde(null, { qps: 48, ms: 1200, quadros: 58 })).toBe(48);
    expect(qpsDesde(null, { qps: null, ms: 400, quadros: 20 })).toBeNull();
  });

  it('com medição anterior, vale só o trecho novo', () => {
    // 3 s a 60 quadros/s antes; 4 s a 25 quadros/s depois de ligar o resto.
    expect(qpsDesde(enviada, { qps: 40, ms: 7000, quadros: 280 })).toBe(25);
  });

  it('trecho novo curto demais: sem número', () => {
    expect(qpsDesde(enviada, { qps: 60, ms: 3500, quadros: 210 })).toBeNull();
  });

  it('contagem zerada pela troca de acabamento: volta ao acumulado', () => {
    expect(qpsDesde(enviada, { qps: 31, ms: 2000, quadros: 62 })).toBe(31);
    expect(qpsDesde(enviada, { qps: null, ms: 500, quadros: 15 })).toBeNull();
  });
});
