import { describe, expect, it } from 'vitest';
import { profundidadeDoPivo, type MedidasDoPivo } from './pivo';

const base: MedidasDoPivo = { sobOCursor: null, amostras: [], aoCentroVisivel: null, minima: 0.045, maxima: 21.5 };

describe('profundidadeDoPivo', () => {
  it('usa a superfície sob o cursor quando o cursor está sobre o modelo', () => {
    expect(profundidadeDoPivo({ ...base, sobOCursor: 0.8, amostras: [0.2, 3], aoCentroVisivel: 5 })).toBe(0.8);
  });

  it('com o cursor fora do modelo, usa a superfície mais próxima entre as amostras da tela', () => {
    expect(profundidadeDoPivo({ ...base, amostras: [2.4, 0.6, 1.1], aoCentroVisivel: 5 })).toBe(0.6);
  });

  it('sem nenhuma superfície na tela, usa a distância ao centro do que está visível', () => {
    expect(profundidadeDoPivo({ ...base, aoCentroVisivel: 3.2 })).toBe(3.2);
  });

  it('ignora medidas que não servem: negativas (atrás da câmera), zero e não finitas', () => {
    expect(profundidadeDoPivo({ ...base, sobOCursor: -0.3, amostras: [Number.NaN, 0, -1, 0.9], aoCentroVisivel: 4 })).toBe(0.9);
    expect(profundidadeDoPivo({ ...base, sobOCursor: Number.POSITIVE_INFINITY, aoCentroVisivel: 4 })).toBe(4);
  });

  it('fica dentro dos limites do controle, para a câmera não se mexer ao reancorar', () => {
    expect(profundidadeDoPivo({ ...base, sobOCursor: 0.001 })).toBe(0.045);
    expect(profundidadeDoPivo({ ...base, sobOCursor: 90 })).toBe(21.5);
  });

  it('aceita limites abertos (durante o voo da câmera o controle fica sem piso e sem teto)', () => {
    expect(profundidadeDoPivo({ ...base, sobOCursor: 0.001, minima: 0, maxima: Number.POSITIVE_INFINITY })).toBe(0.001);
    expect(profundidadeDoPivo({ ...base, sobOCursor: 90, minima: 0, maxima: Number.POSITIVE_INFINITY })).toBe(90);
    expect(profundidadeDoPivo({ ...base, sobOCursor: 0.5, minima: Number.NaN, maxima: 0 })).toBe(0.5);
  });

  it('devolve null quando não há nada utilizável: o ponto de giro fica onde está', () => {
    expect(profundidadeDoPivo(base)).toBeNull();
    expect(profundidadeDoPivo({ ...base, sobOCursor: 0, amostras: [-2], aoCentroVisivel: Number.NaN })).toBeNull();
  });
});
