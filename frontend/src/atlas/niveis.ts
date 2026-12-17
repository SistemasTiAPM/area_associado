import type { NivelAtlas, SistemaAtlas } from './dados';

/**
 * Nível de detalhe por sistema (ADR-0029). O atlas mostra o melhor que o aparelho sustenta: cada
 * sistema entra no nível leve (primeira imagem rápida) e sobe para o detalhado enquanto o total
 * de triângulos couber no orçamento da classe do aparelho. O que limita é a memória de vídeo e a
 * fluidez, não o tamanho do download.
 *
 * Orçamentos: desktop sem limite; Android medido em 16/12/2026 (1,36 milhão a 74 quadros/s);
 * iPhone e iPad conservadores até a medição com o corpo inteiro (P-97).
 */

export type Detalhe = 'automatico' | 'leve' | 'detalhado';
export type ClasseAparelho = 'celular' | 'tablet' | 'desktop';

export interface Aparelho {
  classe: ClasseAparelho;
  ios: boolean;
}

const ORCAMENTO: Record<ClasseAparelho, number> = { celular: 1_500_000, tablet: 2_000_000, desktop: Infinity };
const ORCAMENTO_IOS = 900_000;

export function orcamentoDeTriangulos(aparelho: Aparelho): number {
  return aparelho.ios ? ORCAMENTO_IOS : ORCAMENTO[aparelho.classe];
}

export function aparelhoAtual(): Aparelho {
  const largura = window.innerWidth;
  const classe: ClasseAparelho = largura < 640 ? 'celular' : largura < 1024 ? 'tablet' : 'desktop';
  const agente = navigator.userAgent;
  // O iPad se apresenta como Mac; o que o distingue é a tela de toque.
  const ios = /iPad|iPhone|iPod/.test(agente) || (/Macintosh/.test(agente) && navigator.maxTouchPoints > 1);
  return { classe, ios };
}

/**
 * Nível de cada sistema ligado. `ligados` vem em ordem de prioridade: quem está na frente sobe
 * primeiro para o detalhado quando o orçamento não dá para todos.
 */
export function planejarNiveis(
  ligados: readonly SistemaAtlas[],
  detalhe: Detalhe,
  orcamento: number,
): Map<string, NivelAtlas> {
  const plano = new Map<string, NivelAtlas>();
  if (detalhe !== 'automatico') {
    for (const sistema of ligados) plano.set(sistema.id, detalhe);
    return plano;
  }
  let total = ligados.reduce((soma, sistema) => soma + sistema.arquivos.leve.triangulos, 0);
  for (const sistema of ligados) {
    const acrescimo = sistema.arquivos.detalhado.triangulos - sistema.arquivos.leve.triangulos;
    if (total + acrescimo <= orcamento) {
      total += acrescimo;
      plano.set(sistema.id, 'detalhado');
    } else {
      plano.set(sistema.id, 'leve');
    }
  }
  return plano;
}
