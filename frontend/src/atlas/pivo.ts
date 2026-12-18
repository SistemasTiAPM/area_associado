/**
 * Profundidade do ponto de giro da câmera do atlas: a distância, ao longo do eixo do olhar, entre
 * a câmera e o ponto em torno do qual ela gira, se aproxima e se desloca.
 *
 * Por que existe: o controle de órbita mede tudo por essa distância. O deslocamento da vista
 * (arrasto com o botão direito, com Shift, Ctrl ou Command, ou com dois dedos) anda na tela o
 * equivalente ao cursor só para o que está nessa profundidade, e a aproximação pela roda encolhe
 * essa distância a cada passo. Deixado solto, o ponto de giro se descola do modelo conforme a
 * pessoa navega: fica a centímetros da câmera enquanto a estrutura olhada está bem mais longe, e aí
 * deslocar, girar e aproximar quase não têm efeito (relato de uso de 17/12/2026). A cena reancora
 * o ponto de giro, a cada gesto, na superfície que a pessoa está olhando; este módulo decide a
 * profundidade, sem depender do three, para poder ser testado.
 */

export interface MedidasDoPivo {
  /** Profundidade da superfície sob o cursor, se o cursor está sobre o modelo. */
  sobOCursor: number | null;
  /** Profundidades de superfícies achadas em outros pontos da tela, para o cursor fora do modelo. */
  amostras: readonly number[];
  /** Distância da câmera ao centro do que está visível: o último recurso. */
  aoCentroVisivel: number | null;
  /** Limites de distância do controle de órbita no enquadre atual. */
  minima: number;
  maxima: number;
}

const util = (valor: number | null): valor is number => valor !== null && Number.isFinite(valor) && valor > 0;

/**
 * Ordem: a superfície sob o cursor; senão a mais próxima entre as amostras da tela; senão a
 * distância ao centro do que está visível. O resultado fica dentro dos limites do controle, para a
 * câmera não se mexer ao reancorar. `null` = nada utilizável (o ponto de giro fica onde está).
 */
export function profundidadeDoPivo({ sobOCursor, amostras, aoCentroVisivel, minima, maxima }: MedidasDoPivo): number | null {
  const proximas = amostras.filter(util);
  const escolhida = util(sobOCursor) ? sobOCursor : proximas.length > 0 ? Math.min(...proximas) : aoCentroVisivel;
  if (!util(escolhida)) return null;
  const piso = Number.isFinite(minima) && minima > 0 ? minima : 0;
  const teto = Number.isFinite(maxima) && maxima > piso ? maxima : Infinity;
  const limitada = Math.min(Math.max(escolhida, piso), teto);
  return limitada > 0 ? limitada : null;
}
