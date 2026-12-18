import { describe, expect, it } from 'vitest';
import { ErroAtlas } from './dados';
import { INDICE_BRUTO, INDICE_FEM_BRUTO, SISTEMAS, SISTEMAS_FEM, TERMOS_BRUTO, TERMOS_FEM_BRUTO } from '../test/atlas';
import {
  alternar,
  buscar,
  estruturaVisivel,
  estruturasDe,
  filhosDe,
  montarIndice,
  noDe,
  nomeCompleto,
  nomePrincipal,
  normalizarBusca,
  trilhaDePartes,
  trilhaDeTipos,
} from './indice';

const sistemas = new Set<string>(SISTEMAS);
const indice = () => montarIndice(INDICE_BRUTO, TERMOS_BRUTO, sistemas);
const ids = (consulta: string) => buscar(indice(), consulta).map((e) => e.id);

describe('montarIndice', () => {
  it('junta nomes em português e latim, e separa o lado', () => {
    const femur = indice().porId.get('FMA24475');
    expect(femur).toMatchObject({ pt: 'Fêmur', la: 'Os femoris', lado: 'E', fonte: 'nome', grupo: null });
    expect(femur && nomeCompleto(femur)).toBe('Fêmur (lado esquerdo)');
  });

  it('sem nome próprio em português, mantém o inglês como título e guarda o nome do grupo', () => {
    const ramo = indice().porId.get('FMA3860');
    expect(ramo).toMatchObject({ pt: null, fonte: null, grupo: 'Ramos da artéria coronária esquerda' });
    // O inglês já diz "left": o lado não é repetido no título.
    expect(ramo && nomeCompleto(ramo)).toBe(ramo && nomePrincipal(ramo));
    expect(ramo && nomePrincipal(ramo)).toMatch(/^Diagonal branch/);
  });

  it('ordena as estruturas de cada sistema pelo nome exibido', () => {
    expect(indice().porSistema.get('esqueleto')?.map(nomeCompleto)).toEqual(['Fêmur (lado direito)', 'Fêmur (lado esquerdo)']);
  });

  it('traz os créditos exigidos pelas licenças', () => {
    const { creditos } = indice();
    expect(creditos.malhas.atribuicao).toContain('BodyParts3D');
    expect(creditos.termos).toMatchObject({ licenca: 'CC BY-SA 4.0', urlLicenca: 'https://creativecommons.org/licenses/by-sa/4.0/' });
  });

  it.each([
    ['id fora do formato', { ...INDICE_BRUTO, estruturas: [{ id: 'X1', s: 'esqueleto', en: 'Osso' }] }, TERMOS_BRUTO],
    ['id repetido', { ...INDICE_BRUTO, estruturas: [INDICE_BRUTO.estruturas[0], INDICE_BRUTO.estruturas[0]] }, TERMOS_BRUTO],
    ['sistema que o manifesto não tem', { ...INDICE_BRUTO, estruturas: [{ id: 'FMA1', s: 'musculos', en: 'Músculo' }] }, TERMOS_BRUTO],
    ['lado inválido', { ...INDICE_BRUTO, estruturas: [{ id: 'FMA1', s: 'esqueleto', en: 'Osso', l: 'X' }] }, TERMOS_BRUTO],
    ['nome longo demais', { ...INDICE_BRUTO, estruturas: [{ id: 'FMA1', s: 'esqueleto', en: 'a'.repeat(161) }] }, TERMOS_BRUTO],
    ['lista vazia', { ...INDICE_BRUTO, estruturas: [] }, TERMOS_BRUTO],
    ['versão anterior do índice', { ...INDICE_BRUTO, versao: 1 }, TERMOS_BRUTO],
    ['versão anterior dos termos', INDICE_BRUTO, { ...TERMOS_BRUTO, versao: 1 }],
    ['índice sem a tabela de conceitos', { ...INDICE_BRUTO, conceitos: undefined }, TERMOS_BRUTO],
    ['conceito com o id de uma estrutura', { ...INDICE_BRUTO, conceitos: [{ id: 'FMA3736', en: 'Aorta' }] }, TERMOS_BRUTO],
    ['"parte de" que aponta para nó ausente', { ...INDICE_BRUTO, conceitos: [{ id: 'FMA7184', en: 'Lower limb', p: 'FMA1' }] }, TERMOS_BRUTO],
    ['"tipo" que aponta para o próprio nó', { ...INDICE_BRUTO, conceitos: [...INDICE_BRUTO.conceitos, { id: 'FMA9', en: 'Laço', t: 'FMA9' }] }, TERMOS_BRUTO],
    ['referência fora do formato', { ...INDICE_BRUTO, conceitos: [...INDICE_BRUTO.conceitos, { id: 'FMA9', en: 'Nó', p: '../x' }] }, TERMOS_BRUTO],
    ['licença dos termos fora da Creative Commons', INDICE_BRUTO, { ...TERMOS_BRUTO, url_licenca: 'https://exemplo.test/licenca' }],
    ['termos sem atribuição', INDICE_BRUTO, { ...TERMOS_BRUTO, atribuicao: [] }],
  ])('recusa o conjunto com %s', (_caso, indiceBruto, termosBruto) => {
    expect(() => montarIndice(indiceBruto, termosBruto, sistemas)).toThrow(ErroAtlas);
  });

  it('ignora fonte de nome desconhecida e nome em português fora do formato', () => {
    const termos = { ...TERMOS_BRUTO, termos: { FMA3736: { pt: 42, f: 'inventada' } } };
    expect(montarIndice(INDICE_BRUTO, termos, sistemas).porId.get('FMA3736')).toMatchObject({ pt: null, fonte: null });
  });

  it('guarda os apelidos e aceita o nome revisto pela APM', () => {
    expect(indice().porId.get('FMA24475')?.apelidos).toEqual(['Osso da coxa']);
    const termos = { ...TERMOS_BRUTO, termos: { ...TERMOS_BRUTO.termos, FMA3736: { pt: 'Parte ascendente da aorta', f: 'apm', ap: [7, 'Aorta ascendente'] } } };
    expect(montarIndice(INDICE_BRUTO, termos, sistemas).porId.get('FMA3736')).toMatchObject({
      pt: 'Parte ascendente da aorta',
      fonte: 'apm',
      apelidos: ['Aorta ascendente'],
    });
  });
});

describe('navegação', () => {
  const nomes = (nos: readonly { id: string }[]) => nos.map((no) => no.id);

  it('separa estruturas (com malha) de conceitos (que só agrupam)', () => {
    const base = indice();
    expect(noDe(base, 'FMA24475')?.especie).toBe('estrutura');
    expect(noDe(base, 'FMA7184')).toMatchObject({ especie: 'conceito', pt: 'Membro inferior', la: 'Membrum inferius' });
    expect(noDe(base, 'FMA24980')).toMatchObject({ especie: 'conceito', pt: null, en: 'Left free lower limb' });
    expect(noDe(base, 'FMA1')).toBeUndefined();
  });

  it('"parte de": do que contém ao mais amplo, sem a raiz', () => {
    expect(nomes(trilhaDePartes(indice(), 'FMA24475'))).toEqual(['FMA24980', 'FMA7184']);
    expect(nomes(trilhaDePartes(indice(), 'FMA24474'))).toEqual(['FMA7184']);
    // Quem está direto na raiz não tem trilha: "corpo humano" não ajuda a navegar.
    expect(trilhaDePartes(indice(), 'FMA3734')).toEqual([]);
    expect(trilhaDePartes(indice(), 'FMA3860')).toEqual([]);
  });

  it('"tipo": da classe mais próxima à mais geral, com limite de níveis', () => {
    expect(nomes(trilhaDeTipos(indice(), 'FMA24475'))).toEqual(['FMA7474', 'FMA5018']);
    expect(nomes(trilhaDeTipos(indice(), 'FMA24475', 1))).toEqual(['FMA7474']);
  });

  it('"contém" e exemplares de uma classe, em ordem alfabética', () => {
    const base = indice();
    expect(nomes(filhosDe(base, 'FMA7184').partes)).toEqual(['FMA24474', 'FMA24980']);
    expect(nomes(filhosDe(base, 'FMA7474').tipos)).toEqual(['FMA24474', 'FMA24475']);
    expect(filhosDe(base, 'FMA24475')).toEqual({ partes: [], tipos: [] });
  });

  it('estruturas alcançadas: a própria, as de uma região e as de uma classe', () => {
    const base = indice();
    expect([...estruturasDe(base, 'FMA24475')]).toEqual(['FMA24475']);
    expect([...estruturasDe(base, 'FMA7184')].sort()).toEqual(['FMA24474', 'FMA24475']);
    expect([...estruturasDe(base, 'FMA5018')].sort()).toEqual(['FMA24474', 'FMA24475']);
    // A classe "artéria" alcança a aorta ascendente direto e pelo conceito "aorta".
    expect([...estruturasDe(base, 'FMA50720')]).toEqual(['FMA3736']);
    expect([...estruturasDe(base, 'FMA20394')].sort()).toEqual(['FMA24474', 'FMA24475', 'FMA3736']);
    expect(estruturasDe(base, 'FMA1').size).toBe(0);
    // Mesma resposta, mesmo objeto: o alcance é calculado uma vez por nó.
    expect(estruturasDe(base, 'FMA7184')).toBe(estruturasDe(base, 'FMA7184'));
  });

  it('ciclo nos dados não trava a subida nem a descida', () => {
    const emLaco = {
      ...INDICE_BRUTO,
      conceitos: [
        { id: 'FMA1', en: 'A', p: 'FMA2' },
        { id: 'FMA2', en: 'B', p: 'FMA1' },
      ],
      estruturas: [{ id: 'FMA3', s: 'esqueleto', en: 'Osso', p: 'FMA1' }],
    };
    const base = montarIndice(emLaco, TERMOS_BRUTO, sistemas);
    expect(nomes(trilhaDePartes(base, 'FMA3'))).toEqual(['FMA1', 'FMA2']);
    expect([...estruturasDe(base, 'FMA2')]).toEqual(['FMA3']);
  });
});

describe('buscar', () => {
  it('normaliza acento, caixa e pontuação', () => {
    expect(normalizarBusca('  Fêmur, (Esquerdo)! ')).toBe('femur esquerdo');
  });

  it('acha sem acento e em qualquer caixa', () => {
    expect(ids('FEMUR')).toEqual(['FMA24474', 'FMA24475']);
  });

  it('acha pelo latim e pelo inglês', () => {
    expect(ids('os femoris')).toHaveLength(2);
    expect(ids('ascending')).toEqual(['FMA3736']);
  });

  it('filtra pelo lado escrito em português', () => {
    expect(ids('femur direito')).toEqual(['FMA24474']);
    expect(ids('femur esquerda')).toEqual(['FMA24475']);
  });

  it('exige todas as palavras e devolve vazio para consulta em branco', () => {
    expect(ids('femur aorta')).toEqual([]);
    expect(ids('   ')).toEqual([]);
  });

  it('trata caracteres de expressão regular como texto', () => {
    expect(ids('.*')).toEqual([]);
    expect(ids('(femur')).toHaveLength(2);
  });

  it('põe primeiro o nome que começa pelo texto e respeita o limite', () => {
    expect(ids('aorta')[0]).toBe('FMA3736');
    expect(buscar(indice(), 'femur', 1)).toHaveLength(1);
  });

  it('acha pelo apelido', () => {
    expect(ids('osso da coxa')).toEqual(['FMA24474', 'FMA24475']);
  });

  it('traz regiões e classes com nome em português, depois das estruturas da mesma faixa', () => {
    expect(ids('aorta')).toEqual(['FMA3736', 'FMA3734']);
    expect(ids('membro inferior')).toEqual(['FMA7184']);
    expect(ids('osso longo')).toEqual(['FMA7474']);
  });

  it('deixa fora o conceito sem nome em português e o que não leva a estrutura nenhuma', () => {
    expect(ids('free lower limb')).toEqual([]);
    expect(ids('branch of coronary')).toEqual(['FMA3860']);
    const semAlcance = { ...INDICE_BRUTO, conceitos: [...INDICE_BRUTO.conceitos, { id: 'FMA9', en: 'Spleen' }] };
    const termos = { ...TERMOS_BRUTO, termos: { ...TERMOS_BRUTO.termos, FMA9: { pt: 'Baço', f: 'ponte' } } };
    expect(buscar(montarIndice(semAlcance, termos, sistemas), 'baco')).toEqual([]);
  });
});

describe('visibilidade', () => {
  const femur = () => {
    const estrutura = indice().porId.get('FMA24475');
    if (!estrutura) throw new Error('fixture sem fêmur');
    return estrutura;
  };

  it('segue o sistema ligado e as estruturas ocultas', () => {
    expect(estruturaVisivel(femur(), { sistemas: new Set(['esqueleto']), ocultas: new Set(), isoladas: null })).toBe(true);
    expect(estruturaVisivel(femur(), { sistemas: new Set(['arterias']), ocultas: new Set(), isoladas: null })).toBe(false);
    expect(estruturaVisivel(femur(), { sistemas: new Set(['esqueleto']), ocultas: new Set(['FMA24475']), isoladas: null })).toBe(false);
  });

  it('com um conjunto isolado, só ele aparece, mesmo de sistema desligado', () => {
    const visao = { sistemas: new Set(['arterias']), ocultas: new Set<string>(), isoladas: new Set(['FMA3736']) };
    expect(estruturaVisivel(femur(), visao)).toBe(false);
    expect(estruturaVisivel(femur(), { ...visao, isoladas: new Set(['FMA24474', 'FMA24475']) })).toBe(true);
  });

  it('alternar devolve um conjunto novo', () => {
    const original = new Set(['a']);
    expect([...alternar(original, 'b', true)]).toEqual(['a', 'b']);
    expect([...alternar(original, 'a', false)]).toEqual([]);
    expect([...original]).toEqual(['a']);
  });
});

describe('índice do corpo feminino (ADR-0031)', () => {
  const feminino = () => montarIndice(INDICE_FEM_BRUTO, TERMOS_FEM_BRUTO, new Set<string>(SISTEMAS_FEM));

  it('aceita identificadores FMA e UBERON, como estrutura e como conceito', () => {
    const indice = feminino();
    expect(indice.porId.get('UBERON0000995')).toMatchObject({ especie: 'estrutura', sistema: 'reprodutor', pt: 'Útero', fonte: 'ponte' });
    expect(indice.porId.get('FMA16202')).toMatchObject({ especie: 'estrutura', sistema: 'esqueleto', pt: 'Sacro' });
    expect(indice.conceitos.get('UBERON0000474')).toMatchObject({ especie: 'conceito', pt: 'Sistema genital feminino' });
    expect(noDe(indice, 'UBERON0001987')?.id).toBe('UBERON0001987');
  });

  it('nome traduzido do inglês da fonte fica marcado como tradução', () => {
    const ovario = feminino().porId.get('FMA7214');
    expect(ovario).toMatchObject({ pt: 'Ovário esquerdo', fonte: 'traducao', lado: null });
    // O nome já diz o lado: não é repetido entre parênteses.
    expect(ovario && nomeCompleto(ovario)).toBe('Ovário esquerdo');
  });

  it('grupo com lado: o lado acompanha o nome em português e entra na busca', () => {
    const comLado = {
      ...INDICE_FEM_BRUTO,
      conceitos: [...INDICE_FEM_BRUTO.conceitos, { id: 'FMA7205', en: 'Left kidney', l: 'E', p: 'FMA20394' }],
    };
    const termos = { ...TERMOS_FEM_BRUTO, termos: { ...TERMOS_FEM_BRUTO.termos, FMA7205: { pt: 'Rim', f: 'ponte', ta2: '3359' } } };
    const indice = montarIndice(comLado, termos, new Set<string>(SISTEMAS_FEM));
    const rim = indice.conceitos.get('FMA7205');
    expect(rim).toMatchObject({ especie: 'conceito', pt: 'Rim', lado: 'E' });
    expect(rim && nomeCompleto(rim)).toBe('Rim (lado esquerdo)');
    expect(rim?.chave).toContain('esquerdo');
    // Grupo sem lado no arquivo: nada entre parênteses.
    expect(indice.conceitos.get('UBERON0000474')).toMatchObject({ lado: null });
    // Lado fora de "D"/"E" recusa o conjunto, em grupo como em estrutura.
    const invalido = { ...INDICE_FEM_BRUTO, conceitos: [...INDICE_FEM_BRUTO.conceitos, { id: 'FMA7205', en: 'Left kidney', l: 'X' }] };
    expect(() => montarIndice(invalido, termos, new Set<string>(SISTEMAS_FEM))).toThrow(ErroAtlas);
  });

  it('sem "tipo" na fonte: a navegação é só por "parte de", com a raiz fora da trilha', () => {
    const indice = feminino();
    expect(trilhaDePartes(indice, 'UBERON0000995').map((no) => no.id)).toEqual(['UBERON0000474']);
    expect(trilhaDePartes(indice, 'FMA16202')).toEqual([]);
    expect(trilhaDeTipos(indice, 'UBERON0000995')).toEqual([]);
    expect([...estruturasDe(indice, 'UBERON0000474')].sort()).toEqual(['FMA7214', 'UBERON0000995']);
    expect(filhosDe(indice, 'UBERON0000474').partes.map((no) => no.id)).toEqual(['FMA7214', 'UBERON0000995']);
  });

  it('busca sem acento acha estrutura e grupo do corpo feminino', () => {
    const indice = feminino();
    expect(buscar(indice, 'utero').map((no) => no.id)).toEqual(['UBERON0000995']);
    expect(buscar(indice, 'ovario').map((no) => no.id)).toEqual(['FMA7214']);
    expect(buscar(indice, 'genital').map((no) => no.id)).toEqual(['UBERON0000474']);
  });

  it.each([
    ['UBERON com menos de 7 dígitos', 'UBERON995'],
    ['UBERON com 8 dígitos', 'UBERON00009950'],
    ['prefixo em minúsculas', 'uberon0000995'],
    ['outra ontologia', 'CL0000057'],
    ['FMA com 8 dígitos', 'FMA12345678'],
  ])('recusa o conjunto inteiro com identificador fora do padrão: %s', (_caso, id) => {
    const adulterado = {
      ...INDICE_FEM_BRUTO,
      estruturas: [...INDICE_FEM_BRUTO.estruturas, { id, s: 'reprodutor', en: 'Qualquer' }],
    };
    expect(() => montarIndice(adulterado, TERMOS_FEM_BRUTO, new Set<string>(SISTEMAS_FEM))).toThrow(ErroAtlas);
  });

  it('estrutura de sistema que o corpo não tem é recusada (índice de um corpo não serve ao outro)', () => {
    expect(() => montarIndice(INDICE_FEM_BRUTO, TERMOS_FEM_BRUTO, new Set<string>(SISTEMAS))).toThrow(ErroAtlas);
  });
});
