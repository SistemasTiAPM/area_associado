import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { useLocation } from 'react-router';
import { ApiError } from '../api/client';
import { COMENTARIO_APONTAMENTO_MAX, apontarErroAtlas, type TipoApontamento } from '../api/atlas';
import { CenaAtlas, suporteWebgl, type Acabamento, type SuporteWebgl } from '../atlas/cena';
import {
  ErroAtlas,
  abortado,
  buscarJson,
  buscarMalha,
  buscarManifesto,
  type CodigoErroAtlas,
  type Manifesto,
  type NivelAtlas,
  type SistemaAtlas,
} from '../atlas/dados';
import { montarDescricoes, type Descricao, type DescricoesAtlas } from '../atlas/descricoes';
import { lerEndereco, montarEndereco } from '../atlas/endereco';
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
  trilhaDePartes,
  trilhaDeTipos,
  type Estrutura,
  type IndiceAtlas,
  type No,
} from '../atlas/indice';
import { cabeMedicao, qpsDesde, type MedicaoEnviada } from '../atlas/medicao';
import { aparelhoAtual, orcamentoDeTriangulos, planejarNiveis, type Detalhe } from '../atlas/niveis';
import { Combobox, type OpcaoCombobox } from '../components/Combobox';
import { Dialogo } from '../components/Dialogo';
import { EstadoErro } from '../components/EstadoErro';
import { LinkExterno } from '../components/LinkExterno';
import { Skeleton } from '../components/Skeleton';
import { enviarFila, registrarUso, type ValorDetalhe } from '../lib/analytics';
import { useNavegarSeguro } from '../lib/navegacao';
import { useToast } from '../state/ToastContext';
import '../styles/atlas.css';

/**
 * Atlas de anatomia 3D (ADR-0028, ADR-0029; iniciativa fora da spec v2).
 * Corpo inteiro por sistemas, com busca, ficha de cada estrutura (nomes, onde fica, o que contém
 * e um texto descritivo), navegação entre estruturas e aviso de erro.
 *
 * - Os dados são arquivos estáticos (`atlas/dados.ts`); a única chamada de API é o aviso de erro.
 * - Tudo o que o modelo 3D faz também se faz pela busca, pela lista e pelos botões: quem navega
 *   por teclado ou leitor de tela, ou está num aparelho sem WebGL 2, tem o mesmo conteúdo.
 * - O que está selecionado e os sistemas ligados ficam no fragmento da URL (`atlas/endereco.ts`):
 *   recarregar, voltar e compartilhar levam ao mesmo ponto, e o servidor nunca vê a estrutura.
 * - Texto de terceiros (Wikipédia) entra sempre como texto do React, com a atribuição ao lado.
 * - Analytics: o sistema e o caminho até a ficha, nunca a estrutura consultada nem o termo buscado.
 * - Medição da visita (`atlas_medicao`): só números do aparelho. Uma depois de alguns segundos de
 *   arrasto ou ao sair, o que vier antes; ao sair, outra se houver mais carga do que na anterior
 *   (`atlas/medicao.ts`).
 */

const SISTEMA_INICIAL = 'esqueleto';
/** O endereço dos termos do BodyParts3D vai como texto: o host não está na allowlist de links. */
const URL_LICENCA_MALHAS = 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html';
const ROTA_ANALYTICS = '/area/atlas';
const MS_ARRASTO_PARA_MEDIR = 3000;
const INTERVALO_MEDICAO_MS = 1000;
const MS_BUSCA_ASSENTADA = 1200;
const MEGABYTE = 1024 * 1024;
const PASSO_GIRO_GRAUS = 30;
const FATOR_APROXIMAR = 0.8;
const ITENS_DA_LISTA_CURTA = 8;
const ROTULO_CANVAS =
  'Modelo 3D do corpo humano. Arraste para girar e toque numa estrutura para abrir a ficha. A busca e a lista ao lado fazem o mesmo pelo teclado.';
const DICA_DE_GESTOS =
  'Arraste para girar e role para aproximar. Para deslocar a vista, arraste segurando Shift ou com o botão direito; no celular, arraste com dois dedos.';
const AVISO_SEM_MEMORIA =
  'O modelo foi reaberto no nível leve: este aparelho ficou sem memória de vídeo para o nível detalhado.';

const MENSAGENS_ERRO: Record<CodigoErroAtlas, string> = {
  ausente: 'O atlas ainda não está disponível neste ambiente. Tente de novo mais tarde.',
  rede: 'Não conseguimos baixar o atlas agora. Confira a conexão e tente de novo.',
  dados_invalidos: 'Os arquivos do atlas não vieram como esperado. Tente de novo em alguns minutos.',
  integridade: 'Os arquivos do atlas não conferem com a versão publicada. Tente de novo em alguns minutos.',
};

const LADO_NA_FICHA: Record<NonNullable<Estrutura['lado']>, string> = { D: 'Direito', E: 'Esquerdo' };

const ORIGEM_NOME: Record<NonNullable<No['fonte']>, string> = {
  ponte: 'Terminologia anatômica (TA2), tradução em revisão',
  nome: 'Terminologia anatômica (TA2), por correspondência do nome; tradução em revisão',
  wikidata: 'Wikidata',
  apm: 'Revisto pela APM',
};

const ROTULO_DETALHE: Record<Detalhe, string> = { automatico: 'Automático', leve: 'Leve', detalhado: 'Detalhado' };
const DETALHES: readonly Detalhe[] = ['automatico', 'leve', 'detalhado'];

const TIPOS_APONTAMENTO: readonly { tipo: TipoApontamento; rotulo: string }[] = [
  { tipo: 'nome', rotulo: 'Nome (português, latim ou inglês)' },
  { tipo: 'texto', rotulo: 'Texto descritivo' },
  { tipo: 'modelo', rotulo: 'Modelo 3D (forma, posição ou peça trocada)' },
  { tipo: 'outro', rotulo: 'Outro' },
];

type Carga =
  | { fase: 'carregando' }
  | { fase: 'erro'; codigo: CodigoErroAtlas }
  | { fase: 'pronta'; manifesto: Manifesto; indice: IndiceAtlas };

type EstadoDescricoes = 'carregando' | 'indisponivel' | DescricoesAtlas;
type EstadoSistema = 'baixando' | 'pronto' | 'erro';
/** Por onde o associado chegou à ficha (vai ao analytics; a estrutura, não). */
type OrigemSelecao = 'modelo' | 'busca' | 'lista' | 'trilha' | 'link';

const CONJUNTO_VAZIO: ReadonlySet<string> = new Set();

function megabytes(bytes: number): string {
  return (bytes / MEGABYTE).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Movimento permitido: preferência do sistema e a da conta (`data-animacoes`, SessaoContext). */
function movimentoPermitido(): boolean {
  if (document.documentElement.dataset.animacoes === 'off') return false;
  return !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function registrar(acao: 'atlas_estrutura_ver' | 'atlas_buscar' | 'atlas_sistema_alternar', detalhes: Record<string, ValorDetalhe>) {
  registrarUso({ acao, entidade: 'rota', entidade_id: ROTA_ANALYTICS, detalhes });
}

export function PaginaAtlas() {
  const [carga, setCarga] = useState<Carga>({ fase: 'carregando' });
  const [descricoes, setDescricoes] = useState<EstadoDescricoes>('carregando');
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    const controle = new AbortController();
    setCarga({ fase: 'carregando' });
    setDescricoes('carregando');
    (async () => {
      const manifesto = await buscarManifesto(controle.signal);
      const [indiceBruto, termosBruto] = await Promise.all([
        buscarJson(manifesto.indice, controle.signal),
        buscarJson(manifesto.termos, controle.signal),
      ]);
      const indice = montarIndice(indiceBruto, termosBruto, new Set(manifesto.sistemas.map((s) => s.id)));
      if (controle.signal.aborted) return;
      setCarga({ fase: 'pronta', manifesto, indice });
      // Os textos chegam depois e não seguram a tela: sem eles o atlas funciona, só sem a descrição.
      buscarJson(manifesto.descricoes, controle.signal)
        .then((bruto) => {
          if (!controle.signal.aborted) setDescricoes(montarDescricoes(bruto));
        })
        .catch((falha: unknown) => {
          if (!abortado(falha) && !controle.signal.aborted) setDescricoes('indisponivel');
        });
    })().catch((falha: unknown) => {
      if (abortado(falha) || controle.signal.aborted) return;
      setCarga({ fase: 'erro', codigo: falha instanceof ErroAtlas ? falha.codigo : 'rede' });
    });
    return () => controle.abort();
  }, [tentativa]);

  if (carga.fase === 'carregando') return <Skeleton variante="bloco" rotulo="Carregando o atlas…" />;
  if (carga.fase === 'erro') {
    return (
      <EstadoErro
        titulo="Não conseguimos abrir o atlas"
        mensagem={MENSAGENS_ERRO[carga.codigo]}
        aoTentarNovamente={() => setTentativa((n) => n + 1)}
      />
    );
  }
  return <Atlas manifesto={carga.manifesto} indice={carga.indice} descricoes={descricoes} />;
}

function Atlas({ manifesto, indice, descricoes }: { manifesto: Manifesto; indice: IndiceAtlas; descricoes: EstadoDescricoes }) {
  const suporte: SuporteWebgl = useMemo(suporteWebgl, []);
  const aparelho = useMemo(aparelhoAtual, []);
  const { hash } = useLocation();
  const navegar = useNavegarSeguro();

  const [detalhe, setDetalhe] = useState<Detalhe>('automatico');
  const [raioX, setRaioX] = useState(true);
  const [estados, setEstados] = useState<Readonly<Record<string, EstadoSistema>>>({});
  const [ocultas, setOcultas] = useState<ReadonlySet<string>>(CONJUNTO_VAZIO);
  const [isolado, setIsolado] = useState<string | null>(null);
  const [consulta, setConsulta] = useState('');
  const [listaAberta, setListaAberta] = useState<string | null>(null);
  const [semModelo, setSemModelo] = useState(suporte !== '2');
  const [creditosAbertos, setCreditosAbertos] = useState(false);
  const [apontando, setApontando] = useState(false);
  const [cenaPronta, setCenaPronta] = useState(false);
  const [versaoCena, setVersaoCena] = useState(0);
  const [novaTentativa, setNovaTentativa] = useState(0);
  const [geracaoCena, setGeracaoCena] = useState(0);
  const [tetoLeve, setTetoLeve] = useState(false);

  const tela = useRef<HTMLDivElement>(null);
  const tituloFicha = useRef<HTMLHeadingElement>(null);
  const cena = useRef<CenaAtlas | null>(null);
  const carregamentos = useRef(new Map<string, { nivel: NivelAtlas; controle: AbortController }>());
  const naCena = useRef(new Map<string, NivelAtlas>());
  const semDetalhe = useRef(new Set<string>());
  const enquadrouInicio = useRef(false);
  const inicio = useRef(performance.now());
  const bytesBaixados = useRef(0);
  const msPrimeiroQuadro = useRef<number | null>(null);
  const ultimaMedicao = useRef<MedicaoEnviada | null>(null);
  const medicoesEnviadas = useRef(0);
  const acabamento = useRef<Acabamento>('fisico');
  const perdas = useRef(0);
  const recriando = useRef(false);
  const buscaRegistrada = useRef('');
  const focarFicha = useRef(false);
  const idTitulo = useId();
  const idFicha = useId();

  const ordemSistemas = useMemo(() => manifesto.sistemas.map((s) => s.id), [manifesto]);
  const idsDeSistema = useMemo(() => new Set(ordemSistemas), [ordemSistemas]);
  const nomesDeSistema = useMemo(() => new Map(manifesto.sistemas.map((s) => [s.id, s.nome])), [manifesto]);
  const com3d = suporte === '2' && !semModelo;

  // ------------------------------------------------------------ endereço (fragmento da URL)
  const endereco = useMemo(() => lerEndereco(hash, idsDeSistema), [hash, idsDeSistema]);
  const ligados: ReadonlySet<string> = useMemo(() => {
    if (endereco.sistemas !== null) return new Set(endereco.sistemas);
    return new Set(idsDeSistema.has(SISTEMA_INICIAL) ? [SISTEMA_INICIAL] : ordemSistemas.slice(0, 1));
  }, [endereco.sistemas, idsDeSistema, ordemSistemas]);
  const selecionado = endereco.no === null ? undefined : noDe(indice, endereco.no);
  const idSelecionado = selecionado?.id ?? null;
  const naoEncontrado = endereco.no !== null && selecionado === undefined;
  /** Estrutura a enquadrar assim que a malha dela chegar (escolha por busca, lista, trilha ou link). */
  const focoPendente = useRef<string | null>(endereco.no);

  const ir = useCallback(
    (no: string | null, sistemas: ReadonlySet<string>, substituir: boolean) => {
      navegar(montarEndereco(no, sistemas, ordemSistemas), { replace: substituir });
    },
    [navegar, ordemSistemas],
  );

  const destacadas = useMemo(
    () => (idSelecionado === null ? CONJUNTO_VAZIO : estruturasDe(indice, idSelecionado)),
    [indice, idSelecionado],
  );
  const isoladas = useMemo(() => (isolado === null ? null : estruturasDe(indice, isolado)), [indice, isolado]);
  const noIsolado = isolado === null ? undefined : noDe(indice, isolado);

  /** Sistemas desligados que têm alguma estrutura do que está selecionado. */
  const sistemasFaltando = useMemo(() => {
    const faltam = new Set<string>();
    for (const id of destacadas) {
      const sistema = indice.porId.get(id)?.sistema;
      if (sistema !== undefined && !ligados.has(sistema)) faltam.add(sistema);
    }
    return ordemSistemas.filter((id) => faltam.has(id));
  }, [destacadas, indice, ligados, ordemSistemas]);

  // ------------------------------------------------------------ nível de detalhe por sistema
  const plano = useMemo(
    () =>
      planejarNiveis(
        manifesto.sistemas.filter((s) => ligados.has(s.id)),
        tetoLeve ? 'leve' : detalhe,
        orcamentoDeTriangulos(aparelho),
      ),
    [manifesto, ligados, detalhe, tetoLeve, aparelho],
  );

  // ------------------------------------------------------------ medição da visita
  // A primeira sai com o arrasto ou ao sair; `aoSair` deixa sair outra quando a cena tem mais carga
  // (ou uma perda de contexto a mais) do que a última enviada. Devolve se enviou.
  const enviarMedicao = useCallback(
    (aoSair = false): boolean => {
      const atual = cena.current;
      const comModelo = atual !== null && msPrimeiroQuadro.current !== null;
      const triangulosMil = comModelo ? Math.round(atual.triangulos() / 1000) : 0;
      const anterior = ultimaMedicao.current;
      if (!cabeMedicao(anterior, medicoesEnviadas.current, { triangulosMil, perdas: perdas.current }, aoSair)) return false;
      const detalhes: Record<string, ValorDetalhe> = { classe: aparelho.classe, webgl: suporte };
      let ms = 0;
      let quadros = 0;
      if (comModelo && msPrimeiroQuadro.current !== null) {
        detalhes.nivel = [...naCena.current.values()].includes('detalhado') ? 'detalhado' : 'leve';
        detalhes.sistemas = naCena.current.size;
        detalhes.ms_primeiro_quadro = msPrimeiroQuadro.current;
        detalhes.mb_baixados = Math.ceil(bytesBaixados.current / MEGABYTE);
        detalhes.triangulos_mil = triangulosMil;
        detalhes.acabamento = atual.acabamento;
        const fluidez = atual.fluidez();
        ({ ms, quadros } = fluidez);
        const qps = qpsDesde(anterior, fluidez);
        if (qps !== null) detalhes.qps = qps;
      }
      if (perdas.current > 0) detalhes.perdas = perdas.current;
      ultimaMedicao.current = { triangulosMil, perdas: perdas.current, ms, quadros };
      medicoesEnviadas.current += 1;
      registrarUso({ acao: 'atlas_medicao', entidade: 'rota', entidade_id: ROTA_ANALYTICS, detalhes });
      return true;
    },
    [aparelho, suporte],
  );

  // ------------------------------------------------------------ seleção
  const selecionar = useCallback(
    (id: string | null, origem: OrigemSelecao) => {
      if (id === null) {
        if (idSelecionado !== null) ir(null, ligados, false);
        return;
      }
      const no = noDe(indice, id);
      if (!no) return;
      const sistemas = no.especie === 'estrutura' && !ligados.has(no.sistema) ? alternar(ligados, no.sistema, true) : ligados;
      if (no.especie === 'estrutura') setOcultas((atuais) => (atuais.has(id) ? alternar(atuais, id, false) : atuais));
      // Sai do "mostrando só" quando a escolha nova não faz parte do que estava isolado.
      setIsolado((atual) => (atual !== null && atual !== id && !estruturasDe(indice, atual).has(id) ? null : atual));
      registrar('atlas_estrutura_ver', { sistema: no.especie === 'estrutura' ? no.sistema : 'conceito', origem });
      if (origem !== 'modelo') {
        // Quem tocou no modelo já está olhando para a estrutura: a câmera e o foco ficam onde estão.
        focoPendente.current = id;
        focarFicha.current = true;
      }
      if (id !== idSelecionado || sistemas !== ligados) {
        ir(id, sistemas, false);
      } else if (origem !== 'modelo') {
        const atual = cena.current;
        if (atual?.enquadrar(estruturasDe(indice, id), { animar: true })) focoPendente.current = null;
        tituloFicha.current?.focus();
        focarFicha.current = false;
      }
    },
    [indice, ligados, idSelecionado, ir],
  );

  // A cena guarda os retornos de chamada de quando foi criada: aqui eles sempre veem o estado atual.
  const selecionarAtual = useRef(selecionar);
  useEffect(() => {
    selecionarAtual.current = selecionar;
  }, [selecionar]);

  // Chegou por um endereço que já aponta uma estrutura: conta como abertura por link, uma vez.
  useEffect(() => {
    const no = endereco.no === null ? undefined : noDe(indice, endereco.no);
    if (no) registrar('atlas_estrutura_ver', { sistema: no.especie === 'estrutura' ? no.sistema : 'conceito', origem: 'link' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na chegada à página
  }, []);

  // Leva o foco à ficha quando a escolha veio do teclado ou de uma lista (não do toque no modelo).
  useEffect(() => {
    if (!focarFicha.current || idSelecionado === null) return;
    focarFicha.current = false;
    tituloFicha.current?.focus();
  }, [idSelecionado]);

  // ------------------------------------------------------------ cena 3D
  // Cria a cena quando há WebGL 2; destrói ao sair (libera o contexto e a memória de vídeo).
  useEffect(() => {
    const elemento = tela.current;
    if (suporte !== '2' || !elemento) return;
    const estilo = getComputedStyle(document.documentElement);
    const cor = (nome: string): string =>
      estilo.getPropertyValue(nome).trim() || estilo.getPropertyValue('--atlas-outros').trim() || 'gray';
    let nova: CenaAtlas;
    try {
      nova = new CenaAtlas({
        recipiente: elemento,
        rotulo: ROTULO_CANVAS,
        corDoSistema: (sistema) => cor(`--atlas-${sistema}`),
        corSelecao: cor('--atlas-selecao'),
        acabamento: acabamento.current,
        movimento: movimentoPermitido,
        aoSelecionar: (id) => selecionarAtual.current(id, 'modelo'),
        aoPerderContexto: () => {
          // Faltou memória de vídeo: uma segunda chance só com o nível leve e o material simples;
          // se cair de novo, fica a consulta por texto.
          if (perdas.current > 0) {
            perdas.current += 1;
            setSemModelo(true);
            return;
          }
          perdas.current = 1;
          acabamento.current = 'simples';
          recriando.current = true;
          setTetoLeve(true);
          setGeracaoCena((g) => g + 1);
        },
        aoPrimeiroQuadro: () => {
          if (msPrimeiroQuadro.current === null) msPrimeiroQuadro.current = Math.round(performance.now() - inicio.current);
        },
        aoMudarAcabamento: (novo) => {
          acabamento.current = novo;
        },
      });
    } catch {
      // O navegador anunciou WebGL 2 mas recusou o contexto (memória, driver bloqueado).
      setSemModelo(true);
      return;
    }
    cena.current = nova;
    if (!recriando.current) {
      // Medição é por visita; em desenvolvimento o StrictMode monta, desmonta e monta de novo.
      inicio.current = performance.now();
      msPrimeiroQuadro.current = null;
      bytesBaixados.current = 0;
      ultimaMedicao.current = null;
      medicoesEnviadas.current = 0;
    }
    recriando.current = false;
    enquadrouInicio.current = false;
    setCenaPronta(true);
    const aoRedimensionar = () => nova.redimensionar();
    const observador = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(aoRedimensionar);
    if (observador) observador.observe(elemento);
    else window.addEventListener('resize', aoRedimensionar);
    const emCurso = carregamentos.current;
    const carregados = naCena.current;
    return () => {
      if (observador) observador.disconnect();
      else window.removeEventListener('resize', aoRedimensionar);
      // Saiu da página: manda o que foi medido (a primeira medição, ou outra se a cena cresceu
      // desde a última). Quando a cena só está sendo recriada depois de perder o contexto, a
      // medição sai depois.
      if (msPrimeiroQuadro.current !== null && !recriando.current) enviarMedicao(true);
      for (const carregamento of emCurso.values()) carregamento.controle.abort();
      emCurso.clear();
      carregados.clear();
      cena.current = null;
      setCenaPronta(false);
      nova.destruir();
    };
  }, [suporte, geracaoCena, enviarMedicao]);

  // Aparelho sem modelo 3D: registra o fato (ou a perda de contexto que derrubou o modelo).
  useEffect(() => {
    if (semModelo) enviarMedicao(true);
  }, [semModelo, enviarMedicao]);

  // Fechar ou ocultar a aba não desmonta a página: sem isto, quem abre, olha e fecha (o caso comum
  // no celular) não deixaria medição nenhuma, e quem liga mais sistemas depois da primeira medição
  // não deixaria o estado final. O envio é imediato (`keepalive`), porque o temporizador da fila
  // não dispara numa aba que está fechando.
  useEffect(() => {
    const aoSair = () => {
      if (enviarMedicao(true)) enviarFila(true);
    };
    const aoMudarVisibilidade = () => {
      if (document.visibilityState === 'hidden') aoSair();
    };
    window.addEventListener('pagehide', aoSair);
    document.addEventListener('visibilitychange', aoMudarVisibilidade);
    return () => {
      window.removeEventListener('pagehide', aoSair);
      document.removeEventListener('visibilitychange', aoMudarVisibilidade);
    };
  }, [enviarMedicao]);

  const ligadosAtuais = useRef(ligados);
  useEffect(() => {
    ligadosAtuais.current = ligados;
  }, [ligados]);

  // Mantém na cena exatamente os sistemas ligados. Cada sistema entra no nível leve (a primeira
  // imagem não espera o arquivo grande) e depois troca, sem piscar, para o nível do plano.
  useEffect(() => {
    const atual = cena.current;
    if (!cenaPronta || !atual) return;
    const emCurso = carregamentos.current;
    const carregados = naCena.current;
    for (const sistema of manifesto.sistemas) {
      const id = sistema.id;
      const andamento = emCurso.get(id);
      if (!ligados.has(id)) {
        andamento?.controle.abort();
        emCurso.delete(id);
        carregados.delete(id);
        semDetalhe.current.delete(id);
        atual.removerSistema(id);
        continue;
      }
      const presente = carregados.get(id);
      const desejado = semDetalhe.current.has(id) ? 'leve' : (plano.get(id) ?? 'leve');
      const proximo: NivelAtlas = presente === undefined ? 'leve' : desejado;
      if (presente === proximo) {
        andamento?.controle.abort();
        emCurso.delete(id);
        continue;
      }
      if (andamento?.nivel === proximo) continue;
      andamento?.controle.abort();
      const controle = new AbortController();
      emCurso.set(id, { nivel: proximo, controle });
      const primeiraCarga = presente === undefined;
      if (primeiraCarga) setEstados((e) => ({ ...e, [id]: 'baixando' }));
      buscarMalha(sistema.arquivos[proximo], controle.signal)
        .then(async (dados) => {
          if (controle.signal.aborted) return;
          await atual.adicionarSistema(id, dados);
          if (cena.current !== atual) return;
          if (!ligadosAtuais.current.has(id)) {
            // Desligado durante a leitura do arquivo: o que acabou de entrar sai da cena.
            carregados.delete(id);
            atual.removerSistema(id);
            return;
          }
          // Mesmo que o plano tenha mudado no meio da leitura, o que está na cena é este nível:
          // fica registrado, e a próxima passada do efeito acerta a diferença.
          if (emCurso.get(id)?.controle === controle) emCurso.delete(id);
          carregados.set(id, proximo);
          bytesBaixados.current += dados.byteLength;
          setEstados((e) => ({ ...e, [id]: 'pronto' }));
          setVersaoCena((v) => v + 1);
        })
        .catch((falha: unknown) => {
          if (abortado(falha) || controle.signal.aborted) return;
          emCurso.delete(id);
          if (primeiraCarga) {
            setEstados((e) => ({ ...e, [id]: 'erro' }));
          } else {
            // A melhora de nível falhou: o sistema segue no que já está na tela, sem insistir.
            semDetalhe.current.add(id);
          }
        });
    }
    setEstados((e) => {
      const sobra = Object.keys(e).filter((id) => !ligados.has(id));
      if (sobra.length === 0) return e;
      const resto = { ...e };
      for (const id of sobra) delete resto[id];
      return resto;
    });
  }, [cenaPronta, geracaoCena, ligados, plano, manifesto, novaTentativa, versaoCena]);

  useEffect(() => {
    const atual = cena.current;
    if (!atual) return;
    const visao = { sistemas: ligados, ocultas, isoladas };
    atual.aplicarVisibilidade((id) => {
      const estrutura = indice.porId.get(id);
      return estrutura ? estruturaVisivel(estrutura, visao) : false;
    });
  }, [cenaPronta, geracaoCena, versaoCena, ligados, ocultas, isoladas, indice]);

  // `geracaoCena` entra nas dependências dos efeitos que escrevem na cena: quando ela é recriada
  // (contexto perdido), `cenaPronta` vai a falso e volta a verdadeiro no mesmo ciclo e não muda.
  useEffect(() => {
    cena.current?.destacar(destacadas, raioX);
  }, [cenaPronta, geracaoCena, destacadas, raioX]);

  // Enquadre: de frente no primeiro sistema; depois, voa até o que foi escolhido quando a malha chegar.
  useEffect(() => {
    const atual = cena.current;
    if (!atual || versaoCena === 0) return;
    if (!enquadrouInicio.current) {
      enquadrouInicio.current = true;
      atual.enquadrar(undefined, { deFrente: true });
    }
    if (focoPendente.current !== null && focoPendente.current === idSelecionado) {
      if (atual.enquadrar(destacadas, { animar: true })) focoPendente.current = null;
    }
  }, [versaoCena, idSelecionado, destacadas]);

  // Envio único da medição depois de alguns segundos de arrasto.
  useEffect(() => {
    if (!cenaPronta) return;
    const temporizador = window.setInterval(() => {
      const atual = cena.current;
      if (atual && atual.fluidez().ms >= MS_ARRASTO_PARA_MEDIR) enviarMedicao();
    }, INTERVALO_MEDICAO_MS);
    return () => window.clearInterval(temporizador);
  }, [cenaPronta, enviarMedicao]);

  // ------------------------------------------------------------ busca
  const achados = useMemo(() => buscar(indice, consulta), [indice, consulta]);
  const opcoes: OpcaoCombobox[] = useMemo(
    () =>
      achados.map((no) => ({
        id: no.id,
        rotulo: nomeCompleto(no),
        tipo: no.especie === 'estrutura' ? (nomesDeSistema.get(no.sistema) ?? '') : 'Região ou grupo',
      })),
    [achados, nomesDeSistema],
  );

  const registrarBusca = useCallback((texto: string, resultados: number) => {
    const termo = texto.trim();
    if (termo.length < 2 || buscaRegistrada.current === termo) return;
    buscaRegistrada.current = termo;
    // Só a contagem: o termo buscado diz o que a pessoa procura e não é registrado.
    registrar('atlas_buscar', { resultados: Math.min(resultados, 64) });
  }, []);

  useEffect(() => {
    if (consulta.trim().length < 2) return;
    const temporizador = window.setTimeout(() => registrarBusca(consulta, achados.length), MS_BUSCA_ASSENTADA);
    return () => window.clearTimeout(temporizador);
  }, [consulta, achados.length, registrarBusca]);

  // ------------------------------------------------------------ ações
  const alternarSistema = (sistema: SistemaAtlas, ligar: boolean) => {
    registrar('atlas_sistema_alternar', { sistema: sistema.id, estado: ligar ? 'ligado' : 'desligado' });
    const novos = alternar(ligados, sistema.id, ligar);
    let no = idSelecionado;
    if (!ligar) {
      if (selecionado?.especie === 'estrutura' && selecionado.sistema === sistema.id) no = null;
      if (noIsolado?.especie === 'estrutura' && noIsolado.sistema === sistema.id) setIsolado(null);
      if (listaAberta === sistema.id) setListaAberta(null);
    }
    ir(no, novos, true);
  };

  const ligarFaltantes = () => {
    const novos = new Set(ligados);
    for (const id of sistemasFaltando) novos.add(id);
    focoPendente.current = idSelecionado;
    ir(idSelecionado, novos, true);
  };

  const mostrarTudo = () => {
    setIsolado(null);
    setOcultas(CONJUNTO_VAZIO);
  };

  // Estáveis: o `Dialogo` usa `aoFechar` como dependência de efeito.
  const fecharCreditos = useCallback(() => setCreditosAbertos(false), []);
  const fecharApontamento = useCallback(() => setApontando(false), []);

  const versaoDoApontamento = useCallback(
    (tipo: TipoApontamento): string => {
      if (tipo === 'nome') return manifesto.termos.sha;
      if (tipo === 'texto') return manifesto.descricoes.sha;
      const sistema = selecionado?.especie === 'estrutura' ? manifesto.sistemas.find((s) => s.id === selecionado.sistema) : undefined;
      return tipo === 'modelo' && sistema ? sistema.arquivos.detalhado.sha : manifesto.indice.sha;
    },
    [manifesto, selecionado],
  );

  const totalLigado = manifesto.sistemas
    .filter((s) => ligados.has(s.id))
    .reduce((soma, s) => soma + s.arquivos[plano.get(s.id) ?? 'leve'].bytes, 0);

  return (
    <div className="atlas">
      <p className="aviso atlas__aviso">Conteúdo para estudo. Não orienta conduta. Nomes e textos em revisão.</p>

      <div className="atlas__grade">
        <section className="cartao atlas__palco" aria-labelledby={idTitulo}>
          <h2 id={idTitulo} className="visualmente-oculto">
            Modelo 3D
          </h2>
          {suporte === '2' ? (
            <div ref={tela} className={com3d ? 'atlas__tela' : 'atlas__tela atlas__tela--oculta'} />
          ) : null}
          {com3d ? (
            <div className="atlas__controles" role="group" aria-label="Controles do modelo">
              <button type="button" className="botao botao--secundario atlas__controle" onClick={() => cena.current?.girar(-PASSO_GIRO_GRAUS)}>
                Girar à esquerda
              </button>
              <button type="button" className="botao botao--secundario atlas__controle" onClick={() => cena.current?.girar(PASSO_GIRO_GRAUS)}>
                Girar à direita
              </button>
              <button type="button" className="botao botao--secundario atlas__controle" onClick={() => cena.current?.aproximar(FATOR_APROXIMAR)}>
                Aproximar
              </button>
              <button type="button" className="botao botao--secundario atlas__controle" onClick={() => cena.current?.aproximar(1 / FATOR_APROXIMAR)}>
                Afastar
              </button>
              <button
                type="button"
                className="botao botao--secundario atlas__controle"
                onClick={() => cena.current?.enquadrar(undefined, { deFrente: true, animar: true })}
              >
                Enquadrar tudo
              </button>
            </div>
          ) : (
            <p className="aviso atlas__sem-modelo" role="status">
              Este aparelho ou navegador não exibe o modelo 3D. A busca, a lista de estruturas e as fichas funcionam
              normalmente.
            </p>
          )}
          {com3d ? <p className="atlas__dica">{DICA_DE_GESTOS}</p> : null}
          {com3d && tetoLeve ? (
            <p className="atlas__isolada" role="status">
              {AVISO_SEM_MEMORIA}
            </p>
          ) : null}
          {noIsolado ? (
            <p className="atlas__isolada" role="status">
              Mostrando só: <strong>{nomeCompleto(noIsolado)}</strong>.{' '}
              <button type="button" className="atlas__link" onClick={mostrarTudo}>
                Mostrar tudo
              </button>
            </p>
          ) : null}
        </section>

        <div className="atlas__painel">
          <section className="cartao atlas__bloco atlas__bloco--busca">
            <Combobox
              id="atlas-busca"
              rotulo="Buscar estrutura"
              valor={consulta}
              aoMudar={setConsulta}
              opcoes={opcoes}
              aoEscolher={(opcao) => {
                registrarBusca(consulta, achados.length);
                selecionar(opcao.id, 'busca');
                setConsulta('');
              }}
              placeholder="Ex.: fêmur, aorta, bíceps"
              textoSemResultado="Nenhuma estrutura com esse nome. Tente outra grafia, o nome em latim ou em inglês."
              minimo={2}
            />
          </section>

          <section className="cartao atlas__bloco" aria-labelledby={idFicha}>
            <h2 id={idFicha} className="atlas__titulo-bloco">
              Ficha
            </h2>
            <p className="visualmente-oculto" role="status">
              {selecionado ? `Selecionado: ${nomeCompleto(selecionado)}.` : ''}
            </p>
            {selecionado ? (
              <Ficha
                key={selecionado.id}
                no={selecionado}
                indice={indice}
                descricoes={descricoes}
                refTitulo={tituloFicha}
                sistema={selecionado.especie === 'estrutura' ? (nomesDeSistema.get(selecionado.sistema) ?? '') : null}
                total={destacadas.size}
                sistemasFaltando={sistemasFaltando.map((id) => nomesDeSistema.get(id) ?? id)}
                isolado={isolado === selecionado.id}
                com3d={com3d}
                aoNavegar={(id, origem) => selecionar(id, origem)}
                aoLigarFaltantes={ligarFaltantes}
                aoIsolar={() => setIsolado(selecionado.id)}
                aoMostrarTudo={mostrarTudo}
                aoOcultar={() => {
                  setOcultas((atuais) => alternar(atuais, selecionado.id, true));
                  setIsolado(null);
                  ir(null, ligados, false);
                }}
                aoEnquadrar={() => cena.current?.enquadrar(destacadas, { animar: true })}
                aoApontar={() => setApontando(true)}
                aoFechar={() => selecionar(null, 'lista')}
              />
            ) : (
              <p className="atlas__dica">
                {naoEncontrado
                  ? 'Este endereço aponta para uma estrutura que não está no atlas. Escolha outra pela busca ou pela lista.'
                  : com3d
                    ? 'Toque numa estrutura do modelo, ou escolha uma pela busca ou pela lista, para abrir a ficha.'
                    : 'Escolha uma estrutura pela busca ou pela lista para abrir a ficha.'}
              </p>
            )}
            {ocultas.size > 0 && !noIsolado ? (
              <p className="atlas__dica">
                {ocultas.size === 1 ? '1 estrutura oculta.' : `${ocultas.size} estruturas ocultas.`}{' '}
                <button type="button" className="atlas__link" onClick={mostrarTudo}>
                  Mostrar tudo
                </button>
              </p>
            ) : null}
          </section>

          <section className="cartao atlas__bloco">
            <fieldset className="atlas__sistemas">
              <legend className="atlas__titulo-bloco">Sistemas</legend>
              <ul className="atlas__lista-sistemas">
                {manifesto.sistemas.map((sistema) => (
                  <LinhaSistema
                    key={sistema.id}
                    sistema={sistema}
                    nivel={plano.get(sistema.id) ?? (detalhe === 'leve' || tetoLeve ? 'leve' : 'detalhado')}
                    ligado={ligados.has(sistema.id)}
                    estado={com3d ? estados[sistema.id] : undefined}
                    listaAberta={listaAberta === sistema.id}
                    estruturas={indice.porSistema.get(sistema.id) ?? []}
                    selecionada={idSelecionado}
                    aoAlternar={(ligar) => alternarSistema(sistema, ligar)}
                    aoAbrirLista={(abrir) => setListaAberta(abrir ? sistema.id : null)}
                    aoEscolher={(id) => selecionar(id, 'lista')}
                    aoTentarDeNovo={() => setNovaTentativa((n) => n + 1)}
                  />
                ))}
              </ul>
            </fieldset>
            {com3d ? (
              <>
                <fieldset className="atlas__niveis">
                  <legend className="atlas__titulo-bloco">Detalhe do modelo</legend>
                  {DETALHES.map((opcao) => (
                    <label key={opcao} className="atlas__nivel">
                      <input
                        type="radio"
                        name="atlas-detalhe"
                        value={opcao}
                        checked={detalhe === opcao}
                        disabled={tetoLeve}
                        onChange={() => {
                          semDetalhe.current.clear();
                          setDetalhe(opcao);
                        }}
                      />
                      <span>{ROTULO_DETALHE[opcao]}</span>
                    </label>
                  ))}
                  <p className="atlas__dica">
                    No automático, cada sistema abre no nível leve e passa ao detalhado até onde este aparelho sustenta.
                    Sistemas ligados: {megabytes(totalLigado)} MB.
                  </p>
                </fieldset>
                <label className="atlas__nivel">
                  <input type="checkbox" checked={raioX} onChange={(e) => setRaioX(e.target.checked)} />
                  <span>Raio X: deixar translúcido o que não está selecionado</span>
                </label>
              </>
            ) : null}
          </section>

          <p className="atlas__rodape">
            <button type="button" className="atlas__link" onClick={() => setCreditosAbertos(true)}>
              Créditos e licenças
            </button>
          </p>
        </div>
      </div>

      <Creditos aberto={creditosAbertos} aoFechar={fecharCreditos} indice={indice} descricoes={descricoes} />
      {selecionado ? (
        <DialogoApontamento
          key={selecionado.id}
          aberto={apontando}
          aoFechar={fecharApontamento}
          no={selecionado}
          versaoDe={versaoDoApontamento}
        />
      ) : null}
    </div>
  );
}

function BotaoNo({ no, aoEscolher }: { no: No; aoEscolher: (id: string) => void }) {
  return (
    <button type="button" className="atlas__link atlas__no" lang={no.pt ? undefined : 'en'} onClick={() => aoEscolher(no.id)}>
      {nomeCompleto(no)}
    </button>
  );
}

/** Caminho do mais amplo ao mais próximo ("Membro inferior › Coxa"), cada passo clicável. */
function Trilha({ nos, aoEscolher }: { nos: readonly No[]; aoEscolher: (id: string) => void }) {
  return (
    <ol className="atlas__trilha">
      {nos.map((no) => (
        <li key={no.id}>
          <BotaoNo no={no} aoEscolher={aoEscolher} />
        </li>
      ))}
    </ol>
  );
}

function ListaDeNos({ titulo, nos, aoEscolher }: { titulo: string; nos: readonly No[]; aoEscolher: (id: string) => void }) {
  const [aberta, setAberta] = useState(false);
  const idLista = useId();
  if (nos.length === 0) return null;
  const visiveis = aberta ? nos : nos.slice(0, ITENS_DA_LISTA_CURTA);
  return (
    <div className="atlas__secao">
      <h4 className="atlas__subtitulo">
        {titulo} <span className="atlas__contagem">({nos.length.toLocaleString('pt-BR')})</span>
      </h4>
      <ul id={idLista} className="atlas__nos">
        {visiveis.map((no) => (
          <li key={no.id}>
            <BotaoNo no={no} aoEscolher={aoEscolher} />
          </li>
        ))}
      </ul>
      {nos.length > ITENS_DA_LISTA_CURTA ? (
        <button type="button" className="atlas__link atlas__mais" aria-expanded={aberta} aria-controls={idLista} onClick={() => setAberta(!aberta)}>
          {aberta ? 'Mostrar menos' : `Mostrar todas (${nos.length.toLocaleString('pt-BR')})`}
        </button>
      ) : null}
    </div>
  );
}

function TextoDescritivo({
  no,
  indice,
  descricoes,
  aoEscolher,
}: {
  no: No;
  indice: IndiceAtlas;
  descricoes: EstadoDescricoes;
  aoEscolher: (id: string) => void;
}) {
  if (descricoes === 'carregando') {
    return (
      <p className="atlas__dica" role="status">
        Carregando o texto…
      </p>
    );
  }
  if (descricoes === 'indisponivel') {
    return <p className="atlas__dica">O texto descritivo não pôde ser carregado agora. O restante do atlas funciona normalmente.</p>;
  }
  const descricao: Descricao | undefined = descricoes.porId.get(no.id);
  if (!descricao) {
    return (
      <p className="atlas__dica">
        Ainda sem texto descritivo para {no.especie === 'estrutura' ? 'esta estrutura' : 'este grupo'}.
      </p>
    );
  }
  const referido = descricao.sobre === null ? undefined : noDe(indice, descricao.sobre);
  const { fonte } = descricao;
  return (
    <div className="atlas__texto">
      {referido ? (
        <p className="atlas__sobre">
          O texto abaixo é sobre <BotaoNo no={referido} aoEscolher={aoEscolher} />, o grupo a que esta estrutura
          pertence.
        </p>
      ) : null}
      {descricao.paragrafos.map((paragrafo, posicao) => (
        // Parágrafos de um texto fixo, sem reordenação: a posição serve de chave.
        <p key={posicao}>{paragrafo}</p>
      ))}
      {fonte ? (
        <p className="atlas__fonte">
          Fonte: Wikipédia{descricao.origem === 'wikipedia-en' ? ' em inglês' : ''}, artigo{' '}
          <LinkExterno href={fonte.urlArtigo} className="atlas__link-fonte">
            <span lang={descricao.origem === 'wikipedia-en' ? 'en' : undefined}>«{fonte.titulo}»</span>
          </LinkExterno>
          {descricao.cortado ? ' (trecho inicial)' : ''} ·{' '}
          <LinkExterno href={descricoes.creditos.urlLicenca} className="atlas__link-fonte">
            {descricoes.creditos.licenca}
          </LinkExterno>{' '}
          ·{' '}
          <LinkExterno href={fonte.urlAutores} className="atlas__link-fonte">
            autores
          </LinkExterno>
          .{descricao.origem === 'wikipedia-en' ? ' Tradução automática do inglês, em revisão.' : ''}
        </p>
      ) : (
        <p className="atlas__fonte">Texto revisto pela APM.</p>
      )}
    </div>
  );
}

function Ficha({
  no,
  indice,
  descricoes,
  refTitulo,
  sistema,
  total,
  sistemasFaltando,
  isolado,
  com3d,
  aoNavegar,
  aoLigarFaltantes,
  aoIsolar,
  aoMostrarTudo,
  aoOcultar,
  aoEnquadrar,
  aoApontar,
  aoFechar,
}: {
  no: No;
  indice: IndiceAtlas;
  descricoes: EstadoDescricoes;
  refTitulo: RefObject<HTMLHeadingElement>;
  /** Nome do sistema, só para estrutura. */
  sistema: string | null;
  /** Quantas estruturas do modelo este nó alcança. */
  total: number;
  sistemasFaltando: readonly string[];
  isolado: boolean;
  com3d: boolean;
  aoNavegar: (id: string, origem: OrigemSelecao) => void;
  aoLigarFaltantes: () => void;
  aoIsolar: () => void;
  aoMostrarTudo: () => void;
  aoOcultar: () => void;
  aoEnquadrar: () => void;
  aoApontar: () => void;
  aoFechar: () => void;
}) {
  const pelaTrilha = (id: string) => aoNavegar(id, 'trilha');
  const partes = useMemo(() => trilhaDePartes(indice, no.id).reverse(), [indice, no.id]);
  // Classe sem nome em português é termo de ontologia ("Segment of arterial trunk"): não ajuda
  // quem consulta e fica fora da ficha. As regiões de "Parte de" ficam todas: são o caminho.
  const tipos = useMemo(
    () =>
      trilhaDeTipos(indice, no.id)
        .filter((tipo) => tipo.pt !== null)
        .reverse(),
    [indice, no.id],
  );
  const filhos = useMemo(() => filhosDe(indice, no.id), [indice, no.id]);
  const estrutura = no.especie === 'estrutura' ? no : null;
  return (
    <div className="atlas__ficha">
      <h3 ref={refTitulo} tabIndex={-1} className="atlas__nome" lang={no.pt ? undefined : 'en'}>
        {nomePrincipal(no)}
      </h3>
      <dl className="atlas__dados">
        {estrutura?.pt && estrutura.lado ? (
          <>
            <dt>Lado</dt>
            <dd>{LADO_NA_FICHA[estrutura.lado]}</dd>
          </>
        ) : null}
        {estrutura && estrutura.apelidos.length > 0 ? (
          <>
            <dt>Também chamado</dt>
            <dd>{estrutura.apelidos.join('; ')}</dd>
          </>
        ) : null}
        {no.la ? (
          <>
            <dt>Latim</dt>
            <dd lang="la">{no.la}</dd>
          </>
        ) : null}
        {no.pt ? (
          <>
            <dt>Inglês</dt>
            <dd lang="en">{no.en}</dd>
          </>
        ) : null}
        {sistema !== null ? (
          <>
            <dt>Sistema</dt>
            <dd>{sistema}</dd>
          </>
        ) : (
          <>
            <dt>No modelo</dt>
            <dd>{total === 1 ? '1 estrutura' : `${total.toLocaleString('pt-BR')} estruturas`}</dd>
          </>
        )}
        {partes.length > 0 ? (
          <>
            <dt>Parte de</dt>
            <dd>
              <Trilha nos={partes} aoEscolher={pelaTrilha} />
            </dd>
          </>
        ) : null}
        {tipos.length > 0 ? (
          <>
            <dt>Tipo</dt>
            <dd>
              <Trilha nos={tipos} aoEscolher={pelaTrilha} />
            </dd>
          </>
        ) : null}
      </dl>

      {sistemasFaltando.length > 0 ? (
        <p className="atlas__dica" role="status">
          Parte destas estruturas está em sistemas desligados ({sistemasFaltando.join(', ')}).{' '}
          <button type="button" className="atlas__link" onClick={aoLigarFaltantes}>
            Ligar esses sistemas
          </button>
        </p>
      ) : null}

      <TextoDescritivo no={no} indice={indice} descricoes={descricoes} aoEscolher={pelaTrilha} />

      <ListaDeNos titulo="Contém" nos={filhos.partes} aoEscolher={pelaTrilha} />
      <ListaDeNos titulo="Estruturas deste tipo" nos={filhos.tipos} aoEscolher={pelaTrilha} />

      <p className="atlas__origem">
        Nome em português:{' '}
        {no.fonte
          ? `${ORIGEM_NOME[no.fonte]}.`
          : estrutura?.grupo
            ? `ainda sem nome próprio; o título está em inglês. Faz parte do grupo: ${estrutura.grupo}.`
            : 'ainda sem nome; o título está em inglês.'}
      </p>

      <div className="atlas__acoes">
        {com3d ? (
          <>
            {isolado ? (
              <button type="button" className="botao botao--primario" onClick={aoMostrarTudo}>
                Mostrar tudo
              </button>
            ) : (
              <button type="button" className="botao botao--primario" onClick={aoIsolar}>
                Isolar
              </button>
            )}
            {estrutura ? (
              <button type="button" className="botao botao--secundario" onClick={aoOcultar}>
                Ocultar
              </button>
            ) : null}
            <button type="button" className="botao botao--secundario" onClick={aoEnquadrar}>
              Enquadrar
            </button>
          </>
        ) : null}
        <button type="button" className="botao botao--secundario" onClick={aoFechar}>
          Fechar a ficha
        </button>
      </div>
      <p className="atlas__rodape">
        Achou um erro?{' '}
        <button type="button" className="atlas__link" onClick={aoApontar}>
          Apontar erro
        </button>
      </p>
    </div>
  );
}

function LinhaSistema({
  sistema,
  nivel,
  ligado,
  estado,
  listaAberta,
  estruturas,
  selecionada,
  aoAlternar,
  aoAbrirLista,
  aoEscolher,
  aoTentarDeNovo,
}: {
  sistema: SistemaAtlas;
  nivel: NivelAtlas;
  ligado: boolean;
  estado: EstadoSistema | undefined;
  listaAberta: boolean;
  estruturas: readonly Estrutura[];
  selecionada: string | null;
  aoAlternar: (ligar: boolean) => void;
  aoAbrirLista: (abrir: boolean) => void;
  aoEscolher: (id: string) => void;
  aoTentarDeNovo: () => void;
}) {
  const idCaixa = `atlas-sistema-${sistema.id}`;
  const idLista = `${idCaixa}-lista`;
  return (
    <li className="atlas__sistema">
      <div className="atlas__sistema-linha">
        <label className="atlas__sistema-rotulo" htmlFor={idCaixa}>
          <input id={idCaixa} type="checkbox" checked={ligado} onChange={(e) => aoAlternar(e.target.checked)} />
          <span className={`atlas__cor atlas__cor--${sistema.id}`} aria-hidden="true" />
          <span>{sistema.nome}</span>
        </label>
        <span className="atlas__sistema-meta">
          {sistema.estruturas.toLocaleString('pt-BR')} · {megabytes(sistema.arquivos[nivel].bytes)} MB
        </span>
      </div>
      {ligado && estado === 'baixando' ? (
        <p className="atlas__estado" role="status">
          Baixando…
        </p>
      ) : null}
      {ligado && estado === 'erro' ? (
        <p className="atlas__estado atlas__estado--erro" role="alert">
          Não foi possível baixar este sistema.{' '}
          <button type="button" className="atlas__link" onClick={aoTentarDeNovo}>
            Tentar de novo
          </button>
        </p>
      ) : null}
      <button
        type="button"
        className="atlas__link atlas__abrir-lista"
        aria-expanded={listaAberta}
        aria-controls={idLista}
        onClick={() => aoAbrirLista(!listaAberta)}
      >
        {listaAberta ? 'Fechar a lista' : 'Ver as estruturas'}{' '}
        <span className="visualmente-oculto">de {sistema.nome}</span>
      </button>
      <ul id={idLista} className="atlas__estruturas" hidden={!listaAberta}>
        {listaAberta
          ? estruturas.map((estrutura) => (
              <li key={estrutura.id}>
                <button
                  type="button"
                  className="atlas__estrutura"
                  lang={estrutura.pt ? undefined : 'en'}
                  aria-current={selecionada === estrutura.id ? 'true' : undefined}
                  onClick={() => aoEscolher(estrutura.id)}
                >
                  {nomeCompleto(estrutura)}
                </button>
              </li>
            ))
          : null}
      </ul>
    </li>
  );
}

function DialogoApontamento({
  aberto,
  aoFechar,
  no,
  versaoDe,
}: {
  aberto: boolean;
  aoFechar: () => void;
  no: No;
  versaoDe: (tipo: TipoApontamento) => string;
}) {
  const { mostrar, mostrarErro } = useToast();
  const [tipo, setTipo] = useState<TipoApontamento>('nome');
  const [comentario, setComentario] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const idComentario = useId();
  const idDica = useId();

  const enviar = () => {
    if (enviando) return;
    setEnviando(true);
    setRecusa(null);
    apontarErroAtlas({ estrutura: no.id, tipo, comentario, versao: versaoDe(tipo) })
      .then(() => {
        mostrar('Aviso registrado. Obrigado por ajudar na revisão.');
        setComentario('');
        aoFechar();
      })
      .catch((falha: unknown) => {
        // O limite de avisos é uma resposta esperada: fica escrita no diálogo, não só no toast.
        if (falha instanceof ApiError && falha.status === 429) setRecusa(falha.message);
        else mostrarErro(falha);
      })
      .finally(() => setEnviando(false));
  };

  return (
    <Dialogo
      aberto={aberto}
      titulo="Apontar erro"
      descricao={`Em: ${nomeCompleto(no)}. O aviso vai para a equipe que revisa o atlas.`}
      aoFechar={aoFechar}
      acoes={
        <>
          <button type="button" className="botao botao--primario" disabled={enviando} onClick={enviar}>
            {enviando ? 'Enviando…' : 'Enviar aviso'}
          </button>
          <button type="button" className="botao botao--secundario" onClick={aoFechar}>
            Cancelar
          </button>
        </>
      }
    >
      <div className="atlas__apontamento">
        <fieldset className="atlas__niveis">
          <legend className="campo__rotulo">Onde está o erro</legend>
          {TIPOS_APONTAMENTO.map((opcao) => (
            <label key={opcao.tipo} className="atlas__nivel">
              <input type="radio" name="atlas-apontamento-tipo" value={opcao.tipo} checked={tipo === opcao.tipo} onChange={() => setTipo(opcao.tipo)} />
              <span>{opcao.rotulo}</span>
            </label>
          ))}
        </fieldset>
        <div className="campo">
          <label htmlFor={idComentario} className="campo__rotulo">
            O que está errado (opcional)
          </label>
          <textarea
            id={idComentario}
            className="campo__entrada campo__entrada--texto"
            rows={4}
            maxLength={COMENTARIO_APONTAMENTO_MAX}
            value={comentario}
            aria-describedby={idDica}
            onChange={(e) => setComentario(e.target.value)}
          />
          <p id={idDica} className="campo__dica">
            {comentario.length}/{COMENTARIO_APONTAMENTO_MAX}. Não escreva dados de pacientes nem dados pessoais.
          </p>
        </div>
        {recusa ? (
          <p className="aviso" role="alert">
            {recusa}
          </p>
        ) : null}
      </div>
    </Dialogo>
  );
}

function Creditos({
  aberto,
  aoFechar,
  indice,
  descricoes,
}: {
  aberto: boolean;
  aoFechar: () => void;
  indice: IndiceAtlas;
  descricoes: EstadoDescricoes;
}) {
  const { malhas, termos } = indice.creditos;
  const textos = typeof descricoes === 'string' ? null : descricoes.creditos;
  return (
    <Dialogo
      aberto={aberto}
      titulo="Créditos e licenças"
      descricao="O atlas é montado sobre dados abertos. Os créditos abaixo são exigidos pelas licenças."
      aoFechar={aoFechar}
    >
      <div className="atlas__creditos">
        <h3>Modelo 3D</h3>
        <p>{malhas.atribuicao}.</p>
        <p>
          Licença {malhas.licenca}. Termos: <span className="atlas__endereco">{URL_LICENCA_MALHAS}</span>
        </p>
        <p>
          Alterações feitas pela APM: malhas agrupadas por sistema, simplificadas, convertidas para glTF e reorientadas;
          as cores são da APM.
        </p>
        <h3>Nomes em português e latim</h3>
        <ul>
          {termos.atribuicao.map((linha) => (
            <li key={linha}>{linha}</li>
          ))}
        </ul>
        <p>{termos.alteracoes}</p>
        <p>
          Esta tabela de nomes é distribuída sob a licença{' '}
          <LinkExterno href={termos.urlLicenca} className="atlas__link-fonte">
            {termos.licenca}
          </LinkExterno>
          : você pode copiar e redistribuir os nomes nas mesmas condições.
        </p>
        {textos ? (
          <>
            <h3>Textos descritivos</h3>
            <ul>
              {textos.atribuicao.map((linha) => (
                <li key={linha}>{linha}</li>
              ))}
            </ul>
            <p>{textos.alteracoes}</p>
            <p>
              Cada ficha indica o artigo, a revisão usada e o histórico de autores. Os textos são distribuídos sob a
              licença{' '}
              <LinkExterno href={textos.urlLicenca} className="atlas__link-fonte">
                {textos.licenca}
              </LinkExterno>
              : você pode copiar e redistribuir nas mesmas condições.
            </p>
          </>
        ) : null}
        <h3>Uso</h3>
        <p>
          Material educacional. Os dados de origem não passaram por revisão clínica formal e a citação de uma
          instituição não significa parceria nem endosso.
        </p>
      </div>
    </Dialogo>
  );
}
