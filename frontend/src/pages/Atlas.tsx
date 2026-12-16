import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CenaAtlas, suporteWebgl, type SuporteWebgl } from '../atlas/cena';
import {
  ErroAtlas,
  NIVEIS,
  abortado,
  buscarJson,
  buscarMalha,
  buscarManifesto,
  type CodigoErroAtlas,
  type Manifesto,
  type NivelAtlas,
  type SistemaAtlas,
} from '../atlas/dados';
import {
  alternar,
  buscar,
  estruturaVisivel,
  montarIndice,
  nomeCompleto,
  nomePrincipal,
  type Estrutura,
  type IndiceAtlas,
} from '../atlas/indice';
import { Combobox, type OpcaoCombobox } from '../components/Combobox';
import { Dialogo } from '../components/Dialogo';
import { EstadoErro } from '../components/EstadoErro';
import { Skeleton } from '../components/Skeleton';
import { enviarFila, registrarUso, type ValorDetalhe } from '../lib/analytics';
import '../styles/atlas.css';

/**
 * Atlas de anatomia 3D (ADR-0028; iniciativa fora da spec v2, em prova de conceito).
 * Modelo do corpo inteiro por sistemas, com busca, seleção, isolar e ocultar.
 *
 * - Os dados são arquivos estáticos (`atlas/dados.ts`); a página não chama a API.
 * - Tudo o que o modelo 3D faz também se faz pela busca, pela lista e pelos botões: quem
 *   navega por teclado ou leitor de tela, ou está num aparelho sem WebGL 2, tem o mesmo conteúdo.
 * - Nomes em português são rascunho (decisão de 16/12/2026): a tela avisa e mostra a origem.
 * - Uma medição por visita (`atlas_medicao`): só números do aparelho, nada do que foi consultado.
 *   Sai depois de alguns segundos de arrasto ou, o que vier antes, quando a aba é ocultada ou fechada.
 */

const SISTEMA_INICIAL = 'esqueleto';
/** Endereços das licenças vão como texto: a allowlist de links externos (lib/links.ts) não muda por isto. */
const URL_LICENCA_MALHAS = 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html';
const ROTA_ANALYTICS = '/area/atlas';
const MS_ARRASTO_PARA_MEDIR = 3000;
const INTERVALO_MEDICAO_MS = 1000;
const MEGABYTE = 1024 * 1024;
const PASSO_GIRO_GRAUS = 30;
const ROTULO_CANVAS =
  'Modelo 3D do corpo humano. Arraste para girar e toque numa estrutura para ver o nome. A busca e a lista ao lado fazem o mesmo pelo teclado.';
const FATOR_APROXIMAR = 0.8;

const MENSAGENS_ERRO: Record<CodigoErroAtlas, string> = {
  ausente: 'O atlas ainda não está disponível neste ambiente. Tente de novo mais tarde.',
  rede: 'Não conseguimos baixar o atlas agora. Confira a conexão e tente de novo.',
  dados_invalidos: 'Os arquivos do atlas não vieram como esperado. Tente de novo em alguns minutos.',
  integridade: 'Os arquivos do atlas não conferem com a versão publicada. Tente de novo em alguns minutos.',
};

const LADO_NA_FICHA: Record<NonNullable<Estrutura['lado']>, string> = { D: 'Direito', E: 'Esquerdo' };

const ORIGEM_NOME: Record<NonNullable<Estrutura['fonte']>, string> = {
  ponte: 'Terminologia anatômica (TA2), tradução em revisão',
  nome: 'Terminologia anatômica (TA2), por correspondência do nome; tradução em revisão',
  wikidata: 'Wikidata',
};

type Carga =
  | { fase: 'carregando' }
  | { fase: 'erro'; codigo: CodigoErroAtlas }
  | { fase: 'pronta'; manifesto: Manifesto; indice: IndiceAtlas };

type EstadoSistema = 'baixando' | 'pronto' | 'erro';

interface Medicao {
  megabytes: number;
  triangulos: number;
  msPrimeiroQuadro: number | null;
  qps: number | null;
}

function megabytes(bytes: number): string {
  return (bytes / MEGABYTE).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function classeDoAparelho(): 'celular' | 'tablet' | 'desktop' {
  const largura = window.innerWidth;
  if (largura < 640) return 'celular';
  return largura < 1024 ? 'tablet' : 'desktop';
}

export function PaginaAtlas() {
  const [carga, setCarga] = useState<Carga>({ fase: 'carregando' });
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    const controle = new AbortController();
    setCarga({ fase: 'carregando' });
    (async () => {
      const manifesto = await buscarManifesto(controle.signal);
      const [indiceBruto, termosBruto] = await Promise.all([
        buscarJson(manifesto.indice, controle.signal),
        buscarJson(manifesto.termos, controle.signal),
      ]);
      const indice = montarIndice(indiceBruto, termosBruto, new Set(manifesto.sistemas.map((s) => s.id)));
      if (!controle.signal.aborted) setCarga({ fase: 'pronta', manifesto, indice });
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
  return <Atlas manifesto={carga.manifesto} indice={carga.indice} />;
}

function Atlas({ manifesto, indice }: { manifesto: Manifesto; indice: IndiceAtlas }) {
  const suporte: SuporteWebgl = useMemo(suporteWebgl, []);
  const [nivel, setNivel] = useState<NivelAtlas>('leve');
  const [ligados, setLigados] = useState<ReadonlySet<string>>(() => {
    const inicial = manifesto.sistemas.find((s) => s.id === SISTEMA_INICIAL) ?? manifesto.sistemas[0];
    return new Set(inicial ? [inicial.id] : []);
  });
  const [estados, setEstados] = useState<Readonly<Record<string, EstadoSistema>>>({});
  const [ocultas, setOcultas] = useState<ReadonlySet<string>>(() => new Set());
  const [isolada, setIsolada] = useState<string | null>(null);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [consulta, setConsulta] = useState('');
  const [listaAberta, setListaAberta] = useState<string | null>(null);
  const [semModelo, setSemModelo] = useState(suporte !== '2');
  const [creditosAbertos, setCreditosAbertos] = useState(false);
  const [cenaPronta, setCenaPronta] = useState(false);
  const [versaoCena, setVersaoCena] = useState(0);
  const [novaTentativa, setNovaTentativa] = useState(0);
  const [medicao, setMedicao] = useState<Medicao>({ megabytes: 0, triangulos: 0, msPrimeiroQuadro: null, qps: null });

  const tela = useRef<HTMLDivElement>(null);
  const cena = useRef<CenaAtlas | null>(null);
  const carregamentos = useRef(new Map<string, { nivel: NivelAtlas; controle: AbortController }>());
  const focoPendente = useRef<string | null>(null);
  const enquadrouInicio = useRef(false);
  const inicio = useRef(performance.now());
  const bytesBaixados = useRef(0);
  const msPrimeiroQuadro = useRef<number | null>(null);
  const medicaoEnviada = useRef(false);
  const nivelAtual = useRef(nivel);
  const idTitulo = useId();
  const idFicha = useId();

  const nomesDeSistema = useMemo(() => new Map(manifesto.sistemas.map((s) => [s.id, s.nome])), [manifesto]);
  const com3d = suporte === '2' && !semModelo;

  useEffect(() => {
    nivelAtual.current = nivel;
  }, [nivel]);

  /** Uma medição por visita; sem primeiro quadro (aparelho sem 3D) vai só classe e suporte. */
  const enviarMedicao = useCallback(() => {
    if (medicaoEnviada.current) return;
    medicaoEnviada.current = true;
    const detalhes: Record<string, ValorDetalhe> = { classe: classeDoAparelho(), webgl: suporte };
    const atual = cena.current;
    if (atual && msPrimeiroQuadro.current !== null) {
      detalhes.nivel = nivelAtual.current;
      detalhes.sistemas = carregamentos.current.size;
      detalhes.ms_primeiro_quadro = msPrimeiroQuadro.current;
      detalhes.mb_baixados = Math.ceil(bytesBaixados.current / MEGABYTE);
      detalhes.triangulos_mil = Math.round(atual.triangulos() / 1000);
      const { qps } = atual.fluidez();
      if (qps !== null) detalhes.qps = qps;
    }
    registrarUso({ acao: 'atlas_medicao', entidade: 'rota', entidade_id: ROTA_ANALYTICS, detalhes });
  }, [suporte]);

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
        aoSelecionar: (id) => setSelecionada(id),
        aoPerderContexto: () => setSemModelo(true),
        aoPrimeiroQuadro: () => {
          msPrimeiroQuadro.current = Math.round(performance.now() - inicio.current);
        },
      });
    } catch {
      // O navegador anunciou WebGL 2 mas recusou o contexto (memória, driver bloqueado).
      setSemModelo(true);
      return;
    }
    cena.current = nova;
    // Medição é por cena (em desenvolvimento o StrictMode monta, desmonta e monta de novo).
    inicio.current = performance.now();
    msPrimeiroQuadro.current = null;
    bytesBaixados.current = 0;
    enquadrouInicio.current = false;
    medicaoEnviada.current = false;
    setCenaPronta(true);
    const aoRedimensionar = () => nova.redimensionar();
    const observador = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(aoRedimensionar);
    if (observador) observador.observe(elemento);
    else window.addEventListener('resize', aoRedimensionar);
    const emCurso = carregamentos.current;
    return () => {
      if (observador) observador.disconnect();
      else window.removeEventListener('resize', aoRedimensionar);
      // Saiu antes dos segundos de arrasto: manda o que já foi medido (sem a fluidez).
      if (msPrimeiroQuadro.current !== null) enviarMedicao();
      for (const carregamento of emCurso.values()) carregamento.controle.abort();
      emCurso.clear();
      cena.current = null;
      setCenaPronta(false);
      nova.destruir();
    };
  }, [suporte, enviarMedicao]);

  // Aparelho sem modelo 3D: registra o fato uma vez (é o dado que a prova de conceito procura).
  useEffect(() => {
    if (semModelo) enviarMedicao();
  }, [semModelo, enviarMedicao]);

  // Fechar ou ocultar a aba não desmonta a página: sem isto, quem abre, olha e fecha (o caso comum
  // no celular) não deixaria medição nenhuma. Sem a primeira imagem, o evento sai só com classe e
  // suporte: é quem desistiu antes de o modelo aparecer. O envio é imediato (`keepalive`), porque
  // o temporizador da fila não dispara numa aba que está fechando.
  useEffect(() => {
    const aoSair = () => {
      if (medicaoEnviada.current) return;
      enviarMedicao();
      enviarFila(true);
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

  // Mantém na cena exatamente os sistemas ligados, no nível escolhido.
  useEffect(() => {
    const atual = cena.current;
    if (!cenaPronta || !atual) return;
    const emCurso = carregamentos.current;
    for (const [id, carregamento] of emCurso) {
      if (ligados.has(id) && carregamento.nivel === nivel) continue;
      carregamento.controle.abort();
      emCurso.delete(id);
    }
    for (const sistema of manifesto.sistemas) {
      if (!ligados.has(sistema.id)) {
        atual.removerSistema(sistema.id);
        continue;
      }
      if (emCurso.has(sistema.id)) continue;
      const controle = new AbortController();
      emCurso.set(sistema.id, { nivel, controle });
      setEstados((e) => ({ ...e, [sistema.id]: 'baixando' }));
      buscarMalha(sistema.arquivos[nivel], controle.signal)
        .then(async (dados) => {
          if (controle.signal.aborted) return;
          await atual.adicionarSistema(sistema.id, dados);
          if (controle.signal.aborted) {
            // Desligado durante a leitura do arquivo: sai da cena, a menos que outra carga o substitua.
            if (!emCurso.has(sistema.id)) atual.removerSistema(sistema.id);
            return;
          }
          bytesBaixados.current += dados.byteLength;
          setEstados((e) => ({ ...e, [sistema.id]: 'pronto' }));
          setVersaoCena((v) => v + 1);
        })
        .catch((falha: unknown) => {
          if (abortado(falha) || controle.signal.aborted) return;
          emCurso.delete(sistema.id);
          setEstados((e) => ({ ...e, [sistema.id]: 'erro' }));
        });
    }
  }, [cenaPronta, ligados, nivel, manifesto, novaTentativa]);

  useEffect(() => {
    const atual = cena.current;
    if (!atual) return;
    const visao = { sistemas: ligados, ocultas, isolada };
    atual.aplicarVisibilidade((id) => {
      const estrutura = indice.porId.get(id);
      return estrutura ? estruturaVisivel(estrutura, visao) : false;
    });
  }, [cenaPronta, versaoCena, ligados, ocultas, isolada, indice]);

  useEffect(() => {
    cena.current?.selecionar(selecionada);
  }, [cenaPronta, versaoCena, selecionada]);

  // Enquadre: de frente no primeiro sistema; depois, a estrutura escolhida quando ela chegar.
  useEffect(() => {
    const atual = cena.current;
    if (!atual || versaoCena === 0) return;
    if (!enquadrouInicio.current) {
      enquadrouInicio.current = true;
      atual.enquadrar(undefined, true);
    }
    const pendente = focoPendente.current;
    if (pendente !== null && atual.temEstrutura(pendente)) {
      focoPendente.current = null;
      atual.enquadrar(pendente);
    }
  }, [versaoCena]);

  // Painel de medição e envio único depois de alguns segundos de arrasto.
  useEffect(() => {
    if (!cenaPronta) return;
    const temporizador = window.setInterval(() => {
      const atual = cena.current;
      if (!atual) return;
      const fluidez = atual.fluidez();
      const nova: Medicao = {
        megabytes: bytesBaixados.current,
        triangulos: atual.triangulos(),
        msPrimeiroQuadro: msPrimeiroQuadro.current,
        qps: fluidez.qps,
      };
      setMedicao((anterior) =>
        anterior.megabytes === nova.megabytes &&
        anterior.triangulos === nova.triangulos &&
        anterior.msPrimeiroQuadro === nova.msPrimeiroQuadro &&
        anterior.qps === nova.qps
          ? anterior
          : nova,
      );
      if (fluidez.ms >= MS_ARRASTO_PARA_MEDIR) enviarMedicao();
    }, INTERVALO_MEDICAO_MS);
    return () => window.clearInterval(temporizador);
  }, [cenaPronta, enviarMedicao]);

  const estruturaSelecionada = selecionada === null ? undefined : indice.porId.get(selecionada);
  const estruturaIsolada = isolada === null ? undefined : indice.porId.get(isolada);

  const opcoes: OpcaoCombobox[] = useMemo(
    () =>
      buscar(indice, consulta).map((estrutura) => ({
        id: estrutura.id,
        rotulo: nomeCompleto(estrutura),
        tipo: nomesDeSistema.get(estrutura.sistema) ?? '',
      })),
    [indice, consulta, nomesDeSistema],
  );

  const escolher = useCallback(
    (id: string) => {
      const estrutura = indice.porId.get(id);
      if (!estrutura) return;
      setLigados((atuais) => alternar(atuais, estrutura.sistema, true));
      setOcultas((atuais) => alternar(atuais, id, false));
      setIsolada((atual) => (atual !== null && atual !== id ? null : atual));
      setSelecionada(id);
      if (cena.current?.temEstrutura(id)) cena.current.enquadrar(id);
      else focoPendente.current = id;
    },
    [indice],
  );

  const alternarSistema = (sistema: SistemaAtlas, ligar: boolean) => {
    setLigados((atuais) => alternar(atuais, sistema.id, ligar));
    if (ligar) return;
    setEstados((e) => {
      const resto = { ...e };
      delete resto[sistema.id];
      return resto;
    });
    if (estruturaSelecionada?.sistema === sistema.id) setSelecionada(null);
    if (estruturaIsolada?.sistema === sistema.id) setIsolada(null);
    if (listaAberta === sistema.id) setListaAberta(null);
  };

  const mostrarTudo = () => {
    setIsolada(null);
    setOcultas(new Set());
  };

  // Estável: o `Dialogo` usa `aoFechar` como dependência de efeito.
  const fecharCreditos = useCallback(() => setCreditosAbertos(false), []);

  const totalLigado = manifesto.sistemas
    .filter((s) => ligados.has(s.id))
    .reduce((soma, s) => soma + s.arquivos[nivel].bytes, 0);

  return (
    <div className="atlas">
      <p className="aviso atlas__aviso">
        Prévia em teste. Conteúdo para estudo e consulta rápida: não substitui obra de referência nem orienta conduta.
        Os nomes em português estão em revisão e podem conter erro.
      </p>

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
              <button type="button" className="botao botao--secundario atlas__controle" onClick={() => cena.current?.enquadrar(undefined, true)}>
                Enquadrar tudo
              </button>
            </div>
          ) : (
            <p className="aviso atlas__sem-modelo" role="status">
              Este aparelho ou navegador não exibe o modelo 3D. A busca, a lista de estruturas e os nomes funcionam
              normalmente.
            </p>
          )}
          {estruturaIsolada ? (
            <p className="atlas__isolada" role="status">
              Mostrando só: <strong>{nomeCompleto(estruturaIsolada)}</strong>.{' '}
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
                escolher(opcao.id);
                setConsulta('');
              }}
              placeholder="Ex.: fêmur, aorta, bíceps"
              textoSemResultado="Nenhuma estrutura com esse nome. Tente outra grafia, o nome em latim ou em inglês."
              minimo={2}
            />
          </section>

          <section className="cartao atlas__bloco" aria-labelledby={idFicha}>
            <h2 id={idFicha} className="atlas__titulo-bloco">
              Estrutura selecionada
            </h2>
            {estruturaSelecionada ? (
              <Ficha
                estrutura={estruturaSelecionada}
                sistema={nomesDeSistema.get(estruturaSelecionada.sistema) ?? ''}
                isolada={isolada === estruturaSelecionada.id}
                com3d={com3d}
                aoIsolar={() => setIsolada(estruturaSelecionada.id)}
                aoMostrarTudo={mostrarTudo}
                aoOcultar={() => {
                  setOcultas((atuais) => alternar(atuais, estruturaSelecionada.id, true));
                  setIsolada(null);
                  setSelecionada(null);
                }}
                aoEnquadrar={() => cena.current?.enquadrar(estruturaSelecionada.id)}
              />
            ) : (
              <p className="atlas__dica">
                {com3d
                  ? 'Toque numa estrutura do modelo, ou escolha uma pela busca ou pela lista, para ver o nome.'
                  : 'Escolha uma estrutura pela busca ou pela lista para ver o nome.'}
              </p>
            )}
            {ocultas.size > 0 && !estruturaIsolada ? (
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
                    nivel={nivel}
                    ligado={ligados.has(sistema.id)}
                    estado={com3d ? estados[sistema.id] : undefined}
                    listaAberta={listaAberta === sistema.id}
                    estruturas={indice.porSistema.get(sistema.id) ?? []}
                    selecionada={selecionada}
                    aoAlternar={(ligar) => alternarSistema(sistema, ligar)}
                    aoAbrirLista={(abrir) => setListaAberta(abrir ? sistema.id : null)}
                    aoEscolher={escolher}
                    aoTentarDeNovo={() => setNovaTentativa((n) => n + 1)}
                  />
                ))}
              </ul>
            </fieldset>
            {com3d ? (
              <fieldset className="atlas__niveis">
                <legend className="atlas__titulo-bloco">Detalhe do modelo</legend>
                {NIVEIS.map((opcao) => (
                  <label key={opcao} className="atlas__nivel">
                    <input type="radio" name="atlas-nivel" value={opcao} checked={nivel === opcao} onChange={() => setNivel(opcao)} />
                    <span>{opcao === 'leve' ? 'Leve' : 'Detalhado'}</span>
                  </label>
                ))}
                <p className="atlas__dica">
                  Sistemas ligados neste detalhe: {megabytes(totalLigado)} MB para baixar.
                </p>
              </fieldset>
            ) : null}
          </section>

          {com3d ? (
            <section className="cartao atlas__bloco">
              <h2 className="atlas__titulo-bloco">Medição da prévia</h2>
              <dl className="atlas__medicao">
                <dt>Baixado</dt>
                <dd>{megabytes(medicao.megabytes)} MB</dd>
                <dt>Triângulos na cena</dt>
                <dd>{medicao.triangulos.toLocaleString('pt-BR')}</dd>
                <dt>Primeira imagem</dt>
                <dd>{medicao.msPrimeiroQuadro === null ? 'aguardando' : `${medicao.msPrimeiroQuadro.toLocaleString('pt-BR')} ms`}</dd>
                <dt>Fluidez ao girar</dt>
                <dd>{medicao.qps === null ? 'gire o modelo por alguns segundos' : `${medicao.qps} quadros por segundo`}</dd>
              </dl>
            </section>
          ) : null}

          <p className="atlas__rodape">
            <button type="button" className="atlas__link" onClick={() => setCreditosAbertos(true)}>
              Créditos e licenças
            </button>
          </p>
        </div>
      </div>

      <Creditos aberto={creditosAbertos} aoFechar={fecharCreditos} indice={indice} />
    </div>
  );
}

function Ficha({
  estrutura,
  sistema,
  isolada,
  com3d,
  aoIsolar,
  aoMostrarTudo,
  aoOcultar,
  aoEnquadrar,
}: {
  estrutura: Estrutura;
  sistema: string;
  isolada: boolean;
  com3d: boolean;
  aoIsolar: () => void;
  aoMostrarTudo: () => void;
  aoOcultar: () => void;
  aoEnquadrar: () => void;
}) {
  return (
    <div className="atlas__ficha" aria-live="polite">
      <h3 className="atlas__nome">{nomePrincipal(estrutura)}</h3>
      <dl className="atlas__dados">
        {estrutura.pt && estrutura.lado ? (
          <>
            <dt>Lado</dt>
            <dd>{LADO_NA_FICHA[estrutura.lado]}</dd>
          </>
        ) : null}
        {estrutura.la ? (
          <>
            <dt>Latim</dt>
            <dd lang="la">{estrutura.la}</dd>
          </>
        ) : null}
        {estrutura.pt ? (
          <>
            <dt>Inglês</dt>
            <dd lang="en">{estrutura.en}</dd>
          </>
        ) : null}
        <dt>Sistema</dt>
        <dd>{sistema}</dd>
        <dt>Nome em português</dt>
        <dd>
          {estrutura.fonte
            ? ORIGEM_NOME[estrutura.fonte]
            : estrutura.grupo
              ? `Ainda sem nome próprio em português; o título está em inglês. Faz parte do grupo: ${estrutura.grupo}.`
              : 'Ainda sem nome em português; o título está em inglês.'}
        </dd>
      </dl>
      {com3d ? (
        <div className="atlas__acoes">
          {isolada ? (
            <button type="button" className="botao botao--primario" onClick={aoMostrarTudo}>
              Mostrar tudo
            </button>
          ) : (
            <button type="button" className="botao botao--primario" onClick={aoIsolar}>
              Isolar
            </button>
          )}
          <button type="button" className="botao botao--secundario" onClick={aoOcultar}>
            Ocultar
          </button>
          <button type="button" className="botao botao--secundario" onClick={aoEnquadrar}>
            Enquadrar
          </button>
        </div>
      ) : null}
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

function Creditos({ aberto, aoFechar, indice }: { aberto: boolean; aoFechar: () => void; indice: IndiceAtlas }) {
  const { malhas, termos } = indice.creditos;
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
          Esta tabela de nomes é distribuída sob a licença {termos.licenca}: você pode copiar e redistribuir os nomes
          nas mesmas condições. Texto da licença: <span className="atlas__endereco">{termos.urlLicenca}</span>
        </p>
        <h3>Uso</h3>
        <p>
          Material educacional. Os dados de origem não passaram por revisão clínica formal e a citação de uma
          instituição não significa parceria nem endosso.
        </p>
      </div>
    </Dialogo>
  );
}
