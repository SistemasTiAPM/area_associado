import { CORPOS, ID_SISTEMA, type IdCorpo } from './dados';
import { ID_NO } from './indice';

/**
 * Endereço do atlas (ADR-0029, ADR-0031): o corpo, o que está selecionado e os sistemas ligados
 * ficam no FRAGMENTO da URL (`/area/atlas#e=FMA24475&s=esqueleto,musculos`; no corpo feminino,
 * `#c=f&e=…&s=…`). Sem `c`, vale o masculino: os endereços anteriores ao corpo feminino seguem
 * levando ao mesmo ponto.
 *
 * Por que no fragmento, e não no caminho nem na consulta:
 * - o navegador nunca envia o fragmento ao servidor, então nem um link aberto de fora deixa
 *   no log de acesso qual estrutura foi consultada (ADR-0028: nada do que é consultado é registrado);
 * - o shell reage à troca de caminho (rola ao topo, move o foco, remonta a página, registra
 *   `pagina_ver`); com o fragmento, escolher uma estrutura não derruba a cena 3D.
 *
 * Recarregar, voltar e compartilhar levam ao mesmo ponto. Nada vai para `localStorage`.
 */

export interface EnderecoAtlas {
  /** Identificador pedido (estrutura ou conceito), ainda não conferido contra o índice. */
  no: string | null;
  /** Sistemas ligados; `null` = o endereço não diz, vale o padrão da página. */
  sistemas: readonly string[] | null;
}

const TETO_FRAGMENTO = 600;

function campos(fragmento: string): URLSearchParams | null {
  const bruto = fragmento.startsWith('#') ? fragmento.slice(1) : fragmento;
  return bruto.length === 0 || bruto.length > TETO_FRAGMENTO ? null : new URLSearchParams(bruto);
}

/**
 * Corpo pedido pelo endereço. Qualquer coisa que não seja um corpo conhecido (ausente, vazio,
 * adulterado) é o masculino: o endereço não é confiado, e a página ainda confere se o manifesto
 * tem o corpo (`corpoDoManifesto`).
 */
export function lerCorpoDoEndereco(fragmento: string): IdCorpo {
  const pedido = campos(fragmento)?.get('c');
  return CORPOS.find((corpo) => corpo === pedido) ?? 'm';
}

export function lerEndereco(fragmento: string, sistemasValidos: ReadonlySet<string>): EnderecoAtlas {
  const lidos = campos(fragmento);
  if (lidos === null) return { no: null, sistemas: null };
  const no = lidos.get('e');
  const lista = lidos.get('s');
  const sistemas =
    lista === null
      ? null
      : [...new Set(lista.split(','))].filter((id) => ID_SISTEMA.test(id) && sistemasValidos.has(id));
  return { no: no !== null && ID_NO.test(no) ? no : null, sistemas };
}

/**
 * Destino interno (relativo ao basename `/area`) para o estado dado. Os sistemas saem na ordem
 * de `ordem` (a do manifesto), para o mesmo estado dar sempre o mesmo endereço. O corpo só
 * aparece quando não é o masculino.
 */
export function montarEndereco(
  no: string | null,
  sistemas: ReadonlySet<string>,
  ordem: readonly string[],
  corpo: IdCorpo = 'm',
): string {
  const partes: string[] = [];
  if (corpo !== 'm') partes.push(`c=${corpo}`);
  if (no !== null && ID_NO.test(no)) partes.push(`e=${no}`);
  partes.push(`s=${ordem.filter((id) => sistemas.has(id) && ID_SISTEMA.test(id)).join(',')}`);
  return `/atlas#${partes.join('&')}`;
}

/**
 * Endereço de entrada num corpo, sem estrutura nem sistemas: a página abre com os sistemas padrão
 * dele. É o destino da troca de corpo de quem não tinha escolhido nada; quem tinha vai para o
 * endereço que `correspondencia.ts` monta (ADR-0032). O masculino também leva `c`, para a troca
 * ficar no fragmento e não parecer uma mudança de página ao shell.
 */
export function enderecoDoCorpo(corpo: IdCorpo): string {
  return `/atlas#c=${corpo}`;
}
