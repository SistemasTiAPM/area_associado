import { api } from './client';

/**
 * Atlas de anatomia (ADR-0029). A única chamada de API do atlas: o associado aponta um erro de
 * nome, de texto ou do modelo. Malhas, nomes e textos são arquivos estáticos (`atlas/dados.ts`).
 */

export type TipoApontamento = 'nome' | 'texto' | 'modelo' | 'outro';

/** Unidades UTF-16 (`String.length`, como o `maxLength` conta); o servidor apara e mede de novo. */
export const COMENTARIO_APONTAMENTO_MAX = 500;

export interface PedidoApontamento {
  /** Identificador FMA da estrutura ou do conceito. */
  estrutura: string;
  tipo: TipoApontamento;
  comentario: string;
  /** Versão (16 hexadecimais) do arquivo a que o apontamento se refere. */
  versao: string;
}

export function apontarErroAtlas(pedido: PedidoApontamento) {
  const comentario = pedido.comentario.trim();
  const corpo = {
    estrutura: pedido.estrutura,
    tipo: pedido.tipo,
    versao: pedido.versao,
    ...(comentario ? { comentario } : {}),
  };
  return api<{ id: number }>('/atlas/apontamentos', { metodo: 'POST', corpo });
}
