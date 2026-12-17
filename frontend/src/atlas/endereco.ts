import { ID_SISTEMA } from './dados';
import { ID_NO } from './indice';

/**
 * Endereço do atlas (ADR-0029): o que está selecionado e os sistemas ligados ficam no
 * FRAGMENTO da URL (`/area/atlas#e=FMA24475&s=esqueleto,musculos`).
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

export function lerEndereco(fragmento: string, sistemasValidos: ReadonlySet<string>): EnderecoAtlas {
  const bruto = fragmento.startsWith('#') ? fragmento.slice(1) : fragmento;
  if (bruto.length === 0 || bruto.length > TETO_FRAGMENTO) return { no: null, sistemas: null };
  const campos = new URLSearchParams(bruto);
  const no = campos.get('e');
  const lista = campos.get('s');
  const sistemas =
    lista === null
      ? null
      : [...new Set(lista.split(','))].filter((id) => ID_SISTEMA.test(id) && sistemasValidos.has(id));
  return { no: no !== null && ID_NO.test(no) ? no : null, sistemas };
}

/**
 * Destino interno (relativo ao basename `/area`) para o estado dado. Os sistemas saem na ordem
 * de `ordem` (a do manifesto), para o mesmo estado dar sempre o mesmo endereço.
 */
export function montarEndereco(no: string | null, sistemas: ReadonlySet<string>, ordem: readonly string[]): string {
  const partes: string[] = [];
  if (no !== null && ID_NO.test(no)) partes.push(`e=${no}`);
  partes.push(`s=${ordem.filter((id) => sistemas.has(id) && ID_SISTEMA.test(id)).join(',')}`);
  return `/atlas#${partes.join('&')}`;
}
