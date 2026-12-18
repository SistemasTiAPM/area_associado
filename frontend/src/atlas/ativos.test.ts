import { describe, expect, it } from 'vitest';
import { corpoDoManifesto, lerManifesto, type IdCorpo } from './dados';
import { montarDescricoes } from './descricoes';
import { buscar, montarIndice, noDe } from './indice';

/**
 * Os validadores da página contra os ativos DE VERDADE, gerados por `ferramentas/atlas`
 * (`public/atlas/`, fora do git). Os outros testes usam uma amostra; este prova que o que o
 * pipeline gerou hoje cabe no que a página aceita. Um teto diferente dos dois lados faria a
 * página recusar o arquivo inteiro (foi o que o e2e achou em 17/12/2026: 13 parágrafos contra
 * um teto de 12; e de novo em 18/12/2026, com o corpo feminino, que este teste ainda não cobria).
 * Roda no build da imagem, antes do `vite build`.
 *
 * Num clone sem os ativos não há o que conferir: os casos são pulados (o build exige os ativos
 * por `scripts/conferir-atlas.mjs`).
 *
 * O manifesto traz os dois corpos (ADR-0031) e os dois passam pelos mesmos validadores.
 */
const arquivos = import.meta.glob<unknown>('../../public/atlas/*.json', { eager: true, import: 'default' });
const ler = (nome: string): unknown => arquivos[`../../public/atlas/${nome}`];
const temAtivos = ler('manifesto.json') !== undefined;

/** Por corpo: quantas estruturas, grupos e textos o conjunto tem no mínimo, e uma busca conhecida. */
const CORPOS: { corpo: IdCorpo; nome: string; estruturas: number; conceitos: number; textos: number; busca: string; acha: string }[] = [
  { corpo: 'm', nome: 'masculino', estruturas: 1000, conceitos: 1000, textos: 1000, busca: 'femur', acha: 'FMA24475' },
  { corpo: 'f', nome: 'feminino', estruturas: 500, conceitos: 80, textos: 480, busca: 'utero', acha: 'UBERON0000995' },
];

function montar(corpo: IdCorpo) {
  const manifesto = corpoDoManifesto(lerManifesto(ler('manifesto.json')), corpo);
  const sistemas = new Set(manifesto.sistemas.map((sistema) => sistema.id));
  const indice = montarIndice(ler(manifesto.indice.arquivo), ler(manifesto.termos.arquivo), sistemas);
  return { manifesto, indice };
}

describe.skipIf(!temAtivos)('ativos gerados pelo pipeline', () => {
  it('o manifesto traz os dois corpos, e o atlas abre no masculino', () => {
    const manifesto = lerManifesto(ler('manifesto.json'));
    expect(manifesto.corpos.map((corpo) => corpo.id)).toEqual(['m', 'f']);
  });

  describe.each(CORPOS)('corpo $nome', ({ corpo, estruturas, conceitos, textos, busca, acha }) => {
    it('índice e nomes passam pelos validadores da página', () => {
      const { manifesto, indice } = montar(corpo);
      expect(indice.estruturas.length).toBeGreaterThan(estruturas);
      expect(indice.conceitos.size).toBeGreaterThan(conceitos);
      for (const sistema of manifesto.sistemas) {
        expect(indice.porSistema.get(sistema.id)?.length ?? 0, sistema.id).toBe(sistema.estruturas);
      }
      // Os sistemas ligados ao abrir existem no corpo.
      expect(manifesto.padrao.every((id) => indice.porSistema.has(id))).toBe(true);
    });

    it('textos passam pelos validadores da página', () => {
      const { manifesto } = montar(corpo);
      expect(montarDescricoes(ler(manifesto.descricoes.arquivo)).porId.size).toBeGreaterThan(textos);
    });

    it('todo texto pertence a um nó do índice, e o nó de que ele fala também', () => {
      const { manifesto, indice } = montar(corpo);
      const descricoes = montarDescricoes(ler(manifesto.descricoes.arquivo));
      const orfaos: string[] = [];
      for (const [id, descricao] of descricoes.porId) {
        if (!noDe(indice, id)) orfaos.push(id);
        if (descricao.sobre !== null && !noDe(indice, descricao.sobre)) orfaos.push(`${id}→${descricao.sobre}`);
      }
      expect(orfaos).toEqual([]);
    });

    it('a busca acha uma estrutura conhecida pelo nome em português, sem acento', () => {
      const { indice } = montar(corpo);
      expect(buscar(indice, busca).map((no) => no.id)).toContain(acha);
    });
  });
});
