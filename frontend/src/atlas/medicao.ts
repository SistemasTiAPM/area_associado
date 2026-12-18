/**
 * Medição do atlas (`atlas_medicao`): quando cabe mandar outra na mesma visita e que fluidez ela
 * leva. Sem `three` e sem DOM, para ser testado sozinho.
 *
 * A primeira medição sai depois de alguns segundos de arrasto ou quando a página sai da tela, o
 * que vier antes. No uso comum isso acontece com um ou dois sistemas ligados; o que o associado
 * liga depois ficava sem registro (janela de teste de 18/12/2026: a medição do iPhone saiu com 2
 * sistemas, e os outros 10 foram ligados em seguida). Por isso, ao sair, a página manda outra
 * medição quando há algo novo a dizer: mais triângulos na cena do que na última enviada, ou uma
 * perda do contexto de vídeo que ela ainda não contou.
 *
 * Linhas da mesma visita se reconhecem no banco pelo mesmo associado e pelo mesmo
 * `ms_primeiro_quadro`, que não muda dentro da visita.
 */

/** Tempo mínimo de arrasto para a fluidez valer como número. */
export const MS_MINIMO_FLUIDEZ = 1000;

/** Teto por visita: a primeira e até três de saída, cada uma com mais carga do que a anterior. */
export const MEDICOES_POR_VISITA_MAX = 4;

export interface FluidezMedida {
  /** Quadros por segundo durante o arrasto; `null` enquanto houver pouco tempo medido. */
  qps: number | null;
  /** Tempo de arrasto já medido, em milissegundos. */
  ms: number;
  /** Quadros desenhados nesse tempo. */
  quadros: number;
}

export interface MedicaoEnviada {
  triangulosMil: number;
  perdas: number;
  ms: number;
  quadros: number;
}

export interface EstadoParaMedir {
  triangulosMil: number;
  perdas: number;
}

/**
 * Diz se a medição deve sair agora. A primeira sai sempre; as seguintes só ao sair da página, dentro
 * do teto, e só quando o estado tem mais carga ou mais perdas do que a última enviada.
 */
export function cabeMedicao(
  anterior: MedicaoEnviada | null,
  enviadas: number,
  atual: EstadoParaMedir,
  aoSair: boolean,
): boolean {
  if (anterior === null) return true;
  if (!aoSair || enviadas >= MEDICOES_POR_VISITA_MAX) return false;
  return atual.triangulosMil > anterior.triangulosMil || atual.perdas > anterior.perdas;
}

/**
 * Fluidez do trecho entre a última medição enviada e agora, para a medição de saída falar do estado
 * que mudou e não da média da visita inteira. Sem medição anterior, ou quando a cena zerou a
 * contagem (troca de acabamento), vale o acumulado.
 */
export function qpsDesde(anterior: Pick<MedicaoEnviada, 'ms' | 'quadros'> | null, atual: FluidezMedida): number | null {
  if (anterior === null || atual.ms < anterior.ms || atual.quadros < anterior.quadros) return atual.qps;
  const ms = atual.ms - anterior.ms;
  if (ms < MS_MINIMO_FLUIDEZ) return null;
  return Math.round(((atual.quadros - anterior.quadros) * 1000) / ms);
}
