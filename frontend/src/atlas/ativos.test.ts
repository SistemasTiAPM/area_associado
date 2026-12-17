import { describe, expect, it } from 'vitest';
import { lerManifesto } from './dados';
import { montarDescricoes } from './descricoes';
import { buscar, montarIndice, noDe } from './indice';

/**
 * Os validadores da página contra os ativos DE VERDADE, gerados por `ferramentas/atlas`
 * (`public/atlas/`, fora do git). Os outros testes usam uma amostra; este prova que o que o
 * pipeline gerou hoje cabe no que a página aceita. Um teto diferente dos dois lados faria a
 * página recusar o arquivo inteiro (foi o que o e2e achou em 17/12/2026: 13 parágrafos contra
 * um teto de 12). Roda no build da imagem, antes do `vite build`.
 *
 * Num clone sem os ativos não há o que conferir: os casos são pulados (o build exige os ativos
 * por `scripts/conferir-atlas.mjs`).
 */
const arquivos = import.meta.glob<unknown>('../../public/atlas/*.json', { eager: true, import: 'default' });
const ler = (nome: string): unknown => arquivos[`../../public/atlas/${nome}`];
const temAtivos = ler('manifesto.json') !== undefined;

describe.skipIf(!temAtivos)('ativos gerados pelo pipeline', () => {
  it('manifesto, índice, nomes e textos passam pelos validadores da página', () => {
    const manifesto = lerManifesto(ler('manifesto.json'));
    const sistemas = new Set(manifesto.sistemas.map((sistema) => sistema.id));
    const indice = montarIndice(ler(manifesto.indice.arquivo), ler(manifesto.termos.arquivo), sistemas);
    const descricoes = montarDescricoes(ler(manifesto.descricoes.arquivo));

    expect(indice.estruturas.length).toBeGreaterThan(1000);
    expect(indice.conceitos.size).toBeGreaterThan(1000);
    expect(descricoes.porId.size).toBeGreaterThan(1000);
    for (const sistema of manifesto.sistemas) {
      expect(indice.porSistema.get(sistema.id)?.length ?? 0, sistema.id).toBe(sistema.estruturas);
    }
  });

  it('todo texto pertence a um nó do índice, e o nó de que ele fala também', () => {
    const manifesto = lerManifesto(ler('manifesto.json'));
    const indice = montarIndice(
      ler(manifesto.indice.arquivo),
      ler(manifesto.termos.arquivo),
      new Set(manifesto.sistemas.map((sistema) => sistema.id)),
    );
    const descricoes = montarDescricoes(ler(manifesto.descricoes.arquivo));
    const orfaos: string[] = [];
    for (const [id, descricao] of descricoes.porId) {
      if (!noDe(indice, id)) orfaos.push(id);
      if (descricao.sobre !== null && !noDe(indice, descricao.sobre)) orfaos.push(`${id}→${descricao.sobre}`);
    }
    expect(orfaos).toEqual([]);
  });

  it('a busca acha uma estrutura conhecida pelo nome em português, sem acento', () => {
    const manifesto = lerManifesto(ler('manifesto.json'));
    const indice = montarIndice(
      ler(manifesto.indice.arquivo),
      ler(manifesto.termos.arquivo),
      new Set(manifesto.sistemas.map((sistema) => sistema.id)),
    );
    expect(buscar(indice, 'femur').map((no) => no.id)).toContain('FMA24475');
  });
});
