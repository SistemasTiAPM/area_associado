import type { CorpoAtlas, IdCorpo } from './dados';
import type { EnderecoAtlas } from './endereco';
import { noDe, type IndiceAtlas } from './indice';

/**
 * O que acompanha a pessoa quando ela troca de corpo no atlas (ADR-0032).
 *
 * Os dois corpos vêm de fontes diferentes e têm sistemas próprios; a troca não recomeça a tela:
 * - sistema ligado liga o correspondente no outro corpo (tabela abaixo);
 * - sistema que só um corpo tem (músculos no masculino; mamas e placenta no feminino) volta como
 *   estava na última vez naquele corpo nesta visita; na primeira vez, vale o padrão do corpo;
 * - a estrutura aberta continua aberta se o mesmo identificador existir no outro corpo;
 * - quem não mexeu em nada (endereço sem sistemas nem estrutura) abre o outro corpo no padrão dele.
 *
 * A tabela só diz a correspondência entre sistemas; nada aqui é enviado a lugar nenhum.
 */

/** Para cada sistema de um corpo, os sistemas do OUTRO corpo que mostram a mesma região. */
const PARES: Record<IdCorpo, Readonly<Record<string, readonly string[]>>> = {
  // Do masculino (BodyParts3D) para o feminino (HuBMAP).
  m: {
    esqueleto: ['esqueleto', 'joelho'],
    arterias: ['vasos'],
    veias: ['vasos'],
    urogenital: ['urinario', 'reprodutor'],
    glandulas: ['linfatico'],
    musculos: [],
    outros: [],
  },
  // Do feminino para o masculino.
  f: {
    joelho: ['esqueleto'],
    vasos: ['arterias', 'veias'],
    urinario: ['urogenital'],
    reprodutor: ['urogenital'],
    linfatico: ['glandulas'],
    mama: [],
    placenta: [],
  },
};

/** Sistemas do destino que correspondem a `sistema` da origem. Fora da tabela, vale o mesmo id. */
function paresDe(origem: IdCorpo, sistema: string, validos: ReadonlySet<string>): string[] {
  const alvos = PARES[origem][sistema] ?? [sistema];
  return alvos.filter((id) => validos.has(id));
}

export interface DestinoDaTroca {
  /** Estrutura (ou grupo) que continua aberta; `null` = nenhuma. */
  no: string | null;
  /** Sistemas a ligar, na ordem do manifesto do destino; `null` = o padrão do corpo de destino. */
  sistemas: string[] | null;
  /** Sistemas que estavam ligados e não têm correspondente no destino (ids do corpo de origem). */
  semPar: string[];
  /** Havia uma estrutura aberta e ela não existe no corpo de destino. */
  perdeuNo: boolean;
}

export function destinoDaTroca(entrada: {
  origem: CorpoAtlas;
  destino: CorpoAtlas;
  /** O que o endereço diz no corpo de origem (já conferido contra os sistemas dele). */
  aqui: EnderecoAtlas;
  /** Sistemas ligados na última vez no corpo de destino, nesta visita. */
  lembrados: readonly string[] | null;
  /** Índice do destino; `null` quando não foi possível baixá-lo (a estrutura então não acompanha). */
  indiceDestino: IndiceAtlas | null;
}): DestinoDaTroca {
  const { origem, destino, aqui, lembrados, indiceDestino } = entrada;
  const validos = new Set(destino.sistemas.map((sistema) => sistema.id));
  const guardados = lembrados === null ? null : lembrados.filter((id) => validos.has(id));

  // Ninguém mexeu em nada: o destino abre como da última vez ou, na primeira, no padrão dele.
  if (aqui.sistemas === null && aqui.no === null) {
    return { no: null, sistemas: guardados, semPar: [], perdeuNo: false };
  }

  const ligados = new Set(aqui.sistemas ?? origem.padrao);
  const ligar = new Set<string>();
  const semPar: string[] = [];
  const comPar = new Set<string>();
  for (const sistema of origem.sistemas) {
    const alvos = paresDe(origem.id, sistema.id, validos);
    for (const id of alvos) comPar.add(id);
    if (!ligados.has(sistema.id)) continue;
    if (alvos.length === 0) semPar.push(sistema.id);
    for (const id of alvos) ligar.add(id);
  }
  // O que só o destino tem não depende do que está ligado agora.
  const base = guardados ?? destino.padrao;
  for (const id of base) {
    if (validos.has(id) && !comPar.has(id)) ligar.add(id);
  }

  let no: string | null = null;
  if (aqui.no !== null && indiceDestino !== null) {
    const achado = noDe(indiceDestino, aqui.no);
    if (achado !== undefined) {
      no = achado.id;
      // A estrutura que acompanha aparece: o sistema dela vai ligado.
      if (achado.especie === 'estrutura') ligar.add(achado.sistema);
    }
  }

  return {
    no,
    sistemas: destino.sistemas.map((sistema) => sistema.id).filter((id) => ligar.has(id)),
    semPar,
    perdeuNo: aqui.no !== null && no === null,
  };
}
