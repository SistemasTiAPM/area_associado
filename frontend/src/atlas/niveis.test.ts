import { describe, expect, it } from 'vitest';
import type { SistemaAtlas } from './dados';
import { orcamentoDeTriangulos, planejarNiveis } from './niveis';

function sistema(id: string, leve: number, detalhado: number): SistemaAtlas {
  const malha = (nivel: string, triangulos: number) => ({ arquivo: `${id}-${nivel}.glb`, sha: '0'.repeat(16), bytes: triangulos, triangulos });
  return { id, nome: id, estruturas: 1, arquivos: { leve: malha('leve', leve), detalhado: malha('detalhado', detalhado) } };
}

const ESQUELETO = sistema('esqueleto', 100, 300);
const MUSCULOS = sistema('musculos', 300, 1000);
const VEIAS = sistema('veias', 130, 440);
const niveis = (plano: Map<string, string>) => Object.fromEntries(plano);

describe('nível de detalhe por sistema', () => {
  it('orçamento: desktop sem limite, celular e tablet medidos, iOS conservador em qualquer tela', () => {
    expect(orcamentoDeTriangulos({ classe: 'desktop', ios: false })).toBe(Infinity);
    expect(orcamentoDeTriangulos({ classe: 'celular', ios: false })).toBe(1_500_000);
    expect(orcamentoDeTriangulos({ classe: 'tablet', ios: false })).toBe(2_000_000);
    expect(orcamentoDeTriangulos({ classe: 'desktop', ios: true })).toBe(900_000);
  });

  it('automático sem limite: tudo no detalhado', () => {
    expect(niveis(planejarNiveis([ESQUELETO, MUSCULOS, VEIAS], 'automatico', Infinity))).toEqual({
      esqueleto: 'detalhado',
      musculos: 'detalhado',
      veias: 'detalhado',
    });
  });

  it('automático com orçamento: sobe na ordem dada enquanto o total couber, e pula o que não cabe', () => {
    // Leve de todos = 530. Esqueleto sobe (+200 = 730); músculos não cabem (+700); veias cabem (+310 = 1040).
    expect(niveis(planejarNiveis([ESQUELETO, MUSCULOS, VEIAS], 'automatico', 1100))).toEqual({
      esqueleto: 'detalhado',
      musculos: 'leve',
      veias: 'detalhado',
    });
    expect(niveis(planejarNiveis([ESQUELETO, MUSCULOS, VEIAS], 'automatico', 600))).toEqual({
      esqueleto: 'leve',
      musculos: 'leve',
      veias: 'leve',
    });
  });

  it('escolha manual vale para todos, sem olhar o orçamento', () => {
    expect(niveis(planejarNiveis([ESQUELETO, MUSCULOS], 'detalhado', 10))).toEqual({ esqueleto: 'detalhado', musculos: 'detalhado' });
    expect(niveis(planejarNiveis([ESQUELETO, MUSCULOS], 'leve', Infinity))).toEqual({ esqueleto: 'leve', musculos: 'leve' });
  });

  it('nenhum sistema ligado: plano vazio', () => {
    expect(planejarNiveis([], 'automatico', Infinity).size).toBe(0);
  });
});
