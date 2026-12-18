import type { IdCorpo } from '../atlas/dados';
import { api } from './client';

/**
 * Atlas de anatomia (ADR-0029, ADR-0031). A única chamada de API do atlas: o associado aponta um erro de
 * nome, de texto ou do modelo. Malhas, nomes e textos são arquivos estáticos (`atlas/dados.ts`).
 */

export type TipoApontamento = 'nome' | 'texto' | 'modelo' | 'outro';

/** Unidades UTF-16 (`String.length`, como o `maxLength` conta); o servidor apara e mede de novo. */
export const COMENTARIO_APONTAMENTO_MAX = 500;

export interface PedidoApontamento {
  /** Identificador da estrutura ou do conceito (FMA; no corpo feminino, também UBERON). */
  estrutura: string;
  /** Corpo em que a pessoa estava: o mesmo identificador tem ficha própria em cada um. */
  corpo: IdCorpo;
  tipo: TipoApontamento;
  comentario: string;
  /** Versão (16 hexadecimais) do arquivo a que o apontamento se refere. */
  versao: string;
}

export function apontarErroAtlas(pedido: PedidoApontamento) {
  const comentario = pedido.comentario.trim();
  const corpo = {
    estrutura: pedido.estrutura,
    corpo: pedido.corpo,
    tipo: pedido.tipo,
    versao: pedido.versao,
    ...(comentario ? { comentario } : {}),
  };
  return api<{ id: number }>('/atlas/apontamentos', { metodo: 'POST', corpo });
}
