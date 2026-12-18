import {
  Box3,
  DirectionalLight,
  Group,
  HemisphereLight,
  type Intersection,
  type Material,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Raycaster,
  Scene,
  Sphere,
  type Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { profundidadeDoPivo } from './pivo';

/**
 * Cena 3D do atlas de anatomia (ADR-0028, ADR-0029). É o ÚNICO arquivo que importa `three`: a
 * página conversa com esta classe e os testes unitários a substituem (o jsdom não tem WebGL).
 *
 * Regras que este arquivo cumpre:
 * - CSP sem afrouxar (ADR-0013): GLB sem textura e sem extensão de compressão, então o
 *   carregador não cria `blob:` nem usa WebAssembly; a luz de ambiente é gerada na placa de
 *   vídeo (sem arquivo); nenhum estilo inline (o tamanho do canvas vem do CSS: `setSize(..., false)`).
 * - Bateria e fluidez: desenha sob demanda. Só há laço de quadros enquanto o associado arrasta
 *   o modelo ou durante o voo da câmera (menos de meio segundo); parado, a cena não consome nada.
 * - Movimento só em resposta a uma ação de quem usa (escolher uma estrutura), e nenhum quando a
 *   pessoa pediu menos movimento: aí a câmera corta direto para o destino.
 * - Acabamento: material com brilho e luz de ambiente; se o aparelho não sustentar a fluidez,
 *   cai sozinho para o material simples, uma vez, e avisa a página.
 * - Memória: geometrias e materiais são liberados ao desligar um sistema e ao sair da página.
 * - Ponto de giro: reancorado a cada gesto na superfície que a pessoa está olhando (`pivo.ts`),
 *   para girar, deslocar e aproximar não perderem o efeito conforme ela navega.
 */

export type SuporteWebgl = '2' | '1' | 'ausente';
export type Acabamento = 'fisico' | 'simples';

/** A versão do three em uso exige WebGL 2; WebGL 1 ou nada cai na lista sem o modelo. */
export function suporteWebgl(): SuporteWebgl {
  try {
    const canvas = document.createElement('canvas');
    if (canvas.getContext('webgl2')) return '2';
    if (canvas.getContext('webgl')) return '1';
    return 'ausente';
  } catch {
    return 'ausente';
  }
}

export interface OpcoesCena {
  /**
   * Elemento que recebe o canvas. O canvas é criado e removido por esta classe: cada cena
   * tem o seu, de modo que devolver o contexto WebGL ao sair nunca afeta uma cena seguinte.
   */
  recipiente: HTMLElement;
  /** Nome acessível do canvas (`role="img"`). */
  rotulo: string;
  /** Cor (CSS, de `tokens.css`) do sistema. */
  corDoSistema: (sistema: string) => string;
  corSelecao: string;
  acabamento: Acabamento;
  /** Consultado a cada voo: `false` = a pessoa pediu menos movimento, a câmera corta direto. */
  movimento: () => boolean;
  /** Toque ou clique numa estrutura (id FMA) ou no vazio (`null`). */
  aoSelecionar: (id: string | null) => void;
  aoPerderContexto: () => void;
  /** Chamado uma vez, no primeiro quadro desenhado com algum sistema na cena. */
  aoPrimeiroQuadro: () => void;
  /** O aparelho não sustentou o acabamento com brilho e a cena passou ao simples. */
  aoMudarAcabamento: (acabamento: Acabamento) => void;
}

export interface Fluidez {
  /** Quadros por segundo durante o arrasto; `null` enquanto houver pouco tempo medido. */
  qps: number | null;
  /** Tempo de arrasto já medido, em milissegundos. */
  ms: number;
}

export interface OpcoesEnquadre {
  /** Volta à vista de frente em vez de manter a direção do olhar. */
  deFrente?: boolean;
  /** Voa até o destino (se o movimento estiver permitido) em vez de cortar. */
  animar?: boolean;
}

type MaterialDeSistema = MeshStandardMaterial | MeshLambertMaterial;

interface SistemaNaCena {
  grupo: Group;
  material: MaterialDeSistema;
  /** Versão translúcida, para o que não está em destaque no modo raio X. */
  fantasma: MeshLambertMaterial;
  malhas: Mesh[];
  triangulos: number;
}

interface Voo {
  inicio: number;
  deAlvo: Vector3;
  dePosicao: Vector3;
  destino: Destino;
}

interface Destino {
  alvo: Vector3;
  posicao: Vector3;
  perto: number;
  longe: number;
  distanciaMinima: number;
  distanciaMaxima: number;
}

const CAMPO_DE_VISAO = 35;
const RAZAO_PIXEL_MAXIMA = 2;
const FOLGA_ENQUADRE = 1.2;
const TOLERANCIA_CLIQUE_PX = 6;
const MS_MINIMO_FLUIDEZ = 1000;
const MS_VOO = 450;
const OPACIDADE_FANTASMA = 0.14;
/** Abaixo disto, medido em pelo menos dois segundos de arrasto, o brilho sai. */
const QPS_MINIMO_FISICO = 24;
const MS_PARA_JULGAR_ACABAMENTO = 2000;
const LUZES: Record<Acabamento, { ceu: number; frontal: number; ambiente: number }> = {
  fisico: { ceu: 0.45, frontal: 1.5, ambiente: 0.6 },
  simples: { ceu: 1.25, frontal: 1.7, ambiente: 0 },
};
const EIXO_VERTICAL = new Vector3(0, 1, 0);
/**
 * Pontos da tela (frações da largura e da altura) onde se procura superfície para ancorar o ponto
 * de giro quando o cursor está fora do modelo: o centro e o meio de cada quadrante.
 */
const AMOSTRAS_DO_PIVO: readonly (readonly [number, number])[] = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
];
/** Rolagens a menos disto uma da outra, com o cursor quase parado, são o mesmo gesto. */
const MS_NOVO_GESTO_DE_ROLAGEM = 250;
const PX_NOVO_GESTO_DE_ROLAGEM = 24;
const DIRECAO_FRENTE = new Vector3(0, 0.08, 1).normalize();

function suavizar(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export class CenaAtlas {
  private readonly opcoes: OpcoesCena;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderizador: WebGLRenderer;
  private readonly cena = new Scene();
  private readonly camera = new PerspectiveCamera(CAMPO_DE_VISAO, 1, 0.01, 100);
  private readonly controles: OrbitControls;
  private readonly carregador = new GLTFLoader();
  private readonly raio = new Raycaster();
  private readonly luzDoCeu = new HemisphereLight(0xffffff, 0x5b6b73, 1);
  private readonly luzFrontal = new DirectionalLight(0xffffff, 1);
  private readonly sistemas = new Map<string, SistemaNaCena>();
  private readonly malhas = new Map<string, Mesh>();
  private readonly sistemaDaMalha = new Map<string, string>();

  private materialSelecao: MaterialDeSistema;
  private ambiente: Texture | null = null;
  private acabamentoAtual: Acabamento;
  private destacadas: ReadonlySet<string> = new Set();
  private raioX = true;
  private voo: Voo | null = null;
  private quadroPedido = 0;
  private interagindo = false;
  private destruida = false;
  private primeiroQuadroAvisado = false;
  private inicioArrasto = 0;
  private quadrosArrasto = 0;
  private msArrasto = 0;
  private quadrosMedidos = 0;
  private toque: { id: number; x: number; y: number } | null = null;
  private ultimaRolagem: { quando: number; x: number; y: number } | null = null;

  constructor(opcoes: OpcoesCena) {
    this.opcoes = opcoes;
    this.acabamentoAtual = opcoes.acabamento;
    const canvas = document.createElement('canvas');
    canvas.className = 'atlas__canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', opcoes.rotulo);
    opcoes.recipiente.append(canvas);
    this.canvas = canvas;
    try {
      this.renderizador = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch (falha) {
      canvas.remove();
      throw falha;
    }
    this.renderizador.setClearColor(0x000000, 0);

    this.cena.add(this.luzDoCeu);
    this.luzFrontal.position.set(0.4, 0.9, 1);
    this.camera.add(this.luzFrontal);
    this.cena.add(this.camera);
    this.materialSelecao = this.criarMaterial(opcoes.corSelecao, true);
    this.aplicarLuzes();

    this.controles = new OrbitControls(this.camera, canvas);
    this.controles.enableDamping = false;
    this.controles.zoomToCursor = true;
    this.controles.addEventListener('change', this.pedirQuadro);
    this.controles.addEventListener('start', this.aoComecarArrasto);
    this.controles.addEventListener('end', this.aoTerminarArrasto);

    canvas.addEventListener('pointerdown', this.aoApertar);
    canvas.addEventListener('pointerup', this.aoSoltar);
    // Na captura, para rodar antes do ouvinte do controle de órbita, que aplica a aproximação na hora.
    canvas.addEventListener('wheel', this.aoRolar, { capture: true, passive: true });
    canvas.addEventListener('pointercancel', this.aoCancelarToque);
    canvas.addEventListener('webglcontextlost', this.aoPerderContexto);
    canvas.addEventListener('webglcontextrestored', this.pedirQuadro);

    this.camera.position.copy(DIRECAO_FRENTE).multiplyScalar(3);
    this.redimensionar();
  }

  get acabamento(): Acabamento {
    return this.acabamentoAtual;
  }

  /** Interpreta o GLB e põe o sistema na cena; devolve os triângulos. Substitui o que houver. */
  async adicionarSistema(sistema: string, dados: ArrayBuffer): Promise<number> {
    const gltf = await this.carregador.parseAsync(dados, '');
    const grupo = gltf.scene;
    const descartaveis = new Set<Material>();
    const malhas: Mesh[] = [];
    let triangulos = 0;
    grupo.traverse((objeto) => {
      if (!(objeto instanceof Mesh)) return;
      const material = objeto.material as Material | Material[];
      for (const m of Array.isArray(material) ? material : [material]) descartaveis.add(m);
      malhas.push(objeto);
    });
    for (const m of descartaveis) m.dispose();
    if (this.destruida) {
      for (const malha of malhas) malha.geometry.dispose();
      return 0;
    }
    // A troca de nível (leve → detalhado) não pode piscar nem perder o que estava oculto.
    const visiveis = new Map<string, boolean>();
    for (const malha of this.sistemas.get(sistema)?.malhas ?? []) visiveis.set(malha.name, malha.visible);
    this.removerSistema(sistema);

    const cor = this.opcoes.corDoSistema(sistema);
    const novo: SistemaNaCena = {
      grupo,
      material: this.criarMaterial(cor, false),
      fantasma: new MeshLambertMaterial({ color: cor, transparent: true, opacity: OPACIDADE_FANTASMA, depthWrite: false }),
      malhas,
      triangulos: 0,
    };
    for (const malha of malhas) {
      const geometria = malha.geometry;
      // As normais não vêm no arquivo (economia de transferência): calculadas aqui, uma vez,
      // sobre vértices compartilhados, o que dá o sombreamento suave.
      geometria.computeVertexNormals();
      geometria.computeBoundingBox();
      geometria.computeBoundingSphere();
      malha.material = this.materialDe(malha.name, novo);
      malha.visible = visiveis.get(malha.name) ?? true;
      malha.matrixAutoUpdate = false;
      malha.updateMatrix();
      const indice = geometria.getIndex();
      triangulos += (indice ? indice.count : geometria.getAttribute('position').count) / 3;
      this.malhas.set(malha.name, malha);
      this.sistemaDaMalha.set(malha.name, sistema);
    }
    novo.triangulos = Math.round(triangulos);
    grupo.updateMatrixWorld(true);
    this.cena.add(grupo);
    this.sistemas.set(sistema, novo);
    this.pedirQuadro();
    return novo.triangulos;
  }

  removerSistema(sistema: string): void {
    const atual = this.sistemas.get(sistema);
    if (!atual) return;
    this.cena.remove(atual.grupo);
    for (const malha of atual.malhas) {
      malha.geometry.dispose();
      this.malhas.delete(malha.name);
      this.sistemaDaMalha.delete(malha.name);
    }
    atual.material.dispose();
    atual.fantasma.dispose();
    this.sistemas.delete(sistema);
    this.pedirQuadro();
  }

  temSistema(sistema: string): boolean {
    return this.sistemas.has(sistema);
  }

  temEstrutura(id: string): boolean {
    return this.malhas.has(id);
  }

  aplicarVisibilidade(visivel: (id: string) => boolean): void {
    for (const [id, malha] of this.malhas) malha.visible = visivel(id);
    this.pedirQuadro();
  }

  /**
   * Estruturas em destaque (a escolhida, ou todas as de uma região ou classe). Com o raio X
   * ligado, o resto do que está visível fica translúcido em vez de competir com o destaque.
   */
  destacar(ids: ReadonlySet<string>, raioX: boolean): void {
    this.destacadas = ids;
    this.raioX = raioX;
    this.reaplicarMateriais();
  }

  /**
   * Enquadra as estruturas dadas ou, sem elas, tudo o que está visível. Mantém a direção do
   * olhar, a menos que `deFrente`. Com `animar`, voa até lá; qualquer arrasto interrompe o voo.
   */
  enquadrar(ids?: Iterable<string>, { deFrente = false, animar = false }: OpcoesEnquadre = {}): boolean {
    const destino = this.calcularDestino(ids, deFrente);
    if (!destino) return false;
    this.voo = null;
    if (animar && this.opcoes.movimento()) {
      // Durante o voo os limites cobrem a origem e o destino; os finais entram na chegada.
      this.camera.near = Math.min(this.camera.near, destino.perto);
      this.camera.far = Math.max(this.camera.far, destino.longe);
      this.camera.updateProjectionMatrix();
      this.controles.minDistance = 0;
      this.controles.maxDistance = Infinity;
      this.voo = {
        inicio: performance.now(),
        deAlvo: this.controles.target.clone(),
        dePosicao: this.camera.position.clone(),
        destino,
      };
    } else {
      this.controles.target.copy(destino.alvo);
      this.camera.position.copy(destino.posicao);
      this.aplicarLimites(destino);
      this.controles.update();
    }
    this.pedirQuadro();
    return true;
  }

  /** Gira a câmera em torno do alvo (controle por botão, equivalente ao arrasto). */
  girar(graus: number): void {
    this.concluirVoo();
    const afastamento = this.camera.position.clone().sub(this.controles.target);
    afastamento.applyAxisAngle(EIXO_VERTICAL, (graus * Math.PI) / 180);
    this.camera.position.copy(this.controles.target).add(afastamento);
    this.controles.update();
    this.pedirQuadro();
  }

  /** Aproxima (fator < 1) ou afasta (fator > 1) a câmera do alvo, dentro dos limites. */
  aproximar(fator: number): void {
    this.concluirVoo();
    const afastamento = this.camera.position.clone().sub(this.controles.target);
    const distancia = Math.min(
      Math.max(afastamento.length() * fator, this.controles.minDistance),
      this.controles.maxDistance,
    );
    afastamento.setLength(distancia);
    this.camera.position.copy(this.controles.target).add(afastamento);
    this.controles.update();
    this.pedirQuadro();
  }

  /** Ajusta o desenho ao tamanho que o CSS deu ao canvas. */
  redimensionar(): void {
    const canvas = this.canvas;
    const largura = canvas.clientWidth;
    const altura = canvas.clientHeight;
    if (largura === 0 || altura === 0) return;
    this.renderizador.setPixelRatio(Math.min(window.devicePixelRatio || 1, RAZAO_PIXEL_MAXIMA));
    this.renderizador.setSize(largura, altura, false);
    this.camera.aspect = largura / altura;
    this.camera.updateProjectionMatrix();
    this.pedirQuadro();
  }

  triangulos(): number {
    let total = 0;
    for (const sistema of this.sistemas.values()) total += sistema.triangulos;
    return total;
  }

  fluidez(): Fluidez {
    const emCurso = this.interagindo ? performance.now() - this.inicioArrasto : 0;
    const ms = this.msArrasto + emCurso;
    const quadros = this.quadrosMedidos + (this.interagindo ? this.quadrosArrasto : 0);
    return { qps: ms >= MS_MINIMO_FLUIDEZ ? Math.round((quadros * 1000) / ms) : null, ms: Math.round(ms) };
  }

  destruir(): void {
    if (this.destruida) return;
    this.destruida = true;
    this.voo = null;
    if (this.quadroPedido !== 0) cancelAnimationFrame(this.quadroPedido);
    const canvas = this.canvas;
    canvas.removeEventListener('pointerdown', this.aoApertar);
    canvas.removeEventListener('pointerup', this.aoSoltar);
    canvas.removeEventListener('wheel', this.aoRolar, { capture: true });
    canvas.removeEventListener('pointercancel', this.aoCancelarToque);
    canvas.removeEventListener('webglcontextlost', this.aoPerderContexto);
    canvas.removeEventListener('webglcontextrestored', this.pedirQuadro);
    this.controles.dispose();
    for (const sistema of [...this.sistemas.keys()]) this.removerSistema(sistema);
    this.materialSelecao.dispose();
    this.descartarAmbiente();
    this.renderizador.dispose();
    // Devolve o contexto WebGL já: numa SPA a página sai sem a aba fechar.
    this.renderizador.forceContextLoss();
    canvas.remove();
  }

  private criarMaterial(cor: string, selecao: boolean): MaterialDeSistema {
    const emissao = selecao ? { emissive: cor, emissiveIntensity: 0.25 } : {};
    return this.acabamentoAtual === 'fisico'
      ? new MeshStandardMaterial({ color: cor, roughness: 0.58, metalness: 0, ...emissao })
      : new MeshLambertMaterial({ color: cor, ...emissao });
  }

  /** Luz de ambiente gerada na placa de vídeo (uma sala neutra), sem arquivo de textura. */
  private aplicarLuzes(): void {
    const luzes = LUZES[this.acabamentoAtual];
    this.luzDoCeu.intensity = luzes.ceu;
    this.luzFrontal.intensity = luzes.frontal;
    if (this.acabamentoAtual === 'fisico' && this.ambiente === null) {
      const gerador = new PMREMGenerator(this.renderizador);
      const sala = new RoomEnvironment();
      this.ambiente = gerador.fromScene(sala, 0.04).texture;
      sala.dispose();
      gerador.dispose();
    }
    if (this.acabamentoAtual !== 'fisico') this.descartarAmbiente();
    this.cena.environment = this.ambiente;
    this.cena.environmentIntensity = luzes.ambiente;
  }

  private descartarAmbiente(): void {
    this.cena.environment = null;
    this.ambiente?.dispose();
    this.ambiente = null;
  }

  private mudarAcabamento(acabamento: Acabamento): void {
    if (this.acabamentoAtual === acabamento) return;
    this.acabamentoAtual = acabamento;
    this.materialSelecao.dispose();
    this.materialSelecao = this.criarMaterial(this.opcoes.corSelecao, true);
    for (const [id, sistema] of this.sistemas) {
      sistema.material.dispose();
      sistema.material = this.criarMaterial(this.opcoes.corDoSistema(id), false);
    }
    this.aplicarLuzes();
    this.reaplicarMateriais();
    // A fluidez passa a ser a do acabamento novo: o que foi medido antes não vale mais.
    this.msArrasto = 0;
    this.quadrosMedidos = 0;
    this.opcoes.aoMudarAcabamento(acabamento);
  }

  private materialDe(id: string, sistema: SistemaNaCena): Material {
    if (this.destacadas.has(id)) return this.materialSelecao;
    return this.raioX && this.destacadas.size > 0 ? sistema.fantasma : sistema.material;
  }

  private reaplicarMateriais(): void {
    for (const sistema of this.sistemas.values()) {
      for (const malha of sistema.malhas) malha.material = this.materialDe(malha.name, sistema);
    }
    this.pedirQuadro();
  }

  private calcularDestino(ids: Iterable<string> | undefined, deFrente: boolean): Destino | null {
    const caixa = new Box3();
    const parcial = new Box3();
    const alvos =
      ids === undefined
        ? [...this.malhas.values()].filter((m) => m.visible)
        : Array.from(ids, (id) => this.malhas.get(id));
    for (const malha of alvos) {
      const limites = malha?.geometry.boundingBox;
      if (!malha || !limites) continue;
      caixa.union(parcial.copy(limites).applyMatrix4(malha.matrixWorld));
    }
    if (caixa.isEmpty()) return null;
    const esfera = caixa.getBoundingSphere(new Sphere());
    const raio = Math.max(esfera.radius, 0.01);
    const vertical = (this.camera.fov * Math.PI) / 360;
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distancia = (raio * FOLGA_ENQUADRE) / Math.sin(Math.min(vertical, horizontal));
    // Com um voo em curso, a direção é a do destino dele: a de meio caminho não quer dizer nada.
    const origem = this.voo?.destino ?? { posicao: this.camera.position, alvo: this.controles.target };
    const direcao = deFrente ? DIRECAO_FRENTE.clone() : origem.posicao.clone().sub(origem.alvo).normalize();
    if (direcao.lengthSq() === 0) direcao.copy(DIRECAO_FRENTE);
    return {
      alvo: esfera.center.clone(),
      posicao: esfera.center.clone().addScaledVector(direcao, distancia),
      perto: Math.max(distancia / 200, 0.001),
      longe: distancia * 50 + raio * 4,
      distanciaMinima: raio * 0.05,
      distanciaMaxima: Math.max(distancia * 6, 8),
    };
  }

  private aplicarLimites(destino: Destino): void {
    this.camera.near = destino.perto;
    this.camera.far = destino.longe;
    this.camera.updateProjectionMatrix();
    this.controles.minDistance = destino.distanciaMinima;
    this.controles.maxDistance = destino.distanciaMaxima;
  }

  /** Termina o voo onde a câmera estiver (arrasto ou botão no meio do caminho). */
  private concluirVoo(): void {
    const voo = this.voo;
    if (!voo) return;
    this.voo = null;
    this.aplicarLimites(voo.destino);
  }

  private avancarVoo(): void {
    const voo = this.voo;
    if (!voo) return;
    const fracao = Math.min((performance.now() - voo.inicio) / MS_VOO, 1);
    const passo = suavizar(fracao);
    this.controles.target.lerpVectors(voo.deAlvo, voo.destino.alvo, passo);
    this.camera.position.lerpVectors(voo.dePosicao, voo.destino.posicao, passo);
    if (fracao >= 1) this.concluirVoo();
    this.controles.update();
  }

  private readonly pedirQuadro = (): void => {
    if (this.destruida || this.quadroPedido !== 0) return;
    this.quadroPedido = requestAnimationFrame(this.desenhar);
  };

  private readonly desenhar = (): void => {
    this.quadroPedido = 0;
    if (this.destruida) return;
    this.avancarVoo();
    this.renderizador.render(this.cena, this.camera);
    if (!this.primeiroQuadroAvisado && this.sistemas.size > 0) {
      this.primeiroQuadroAvisado = true;
      this.opcoes.aoPrimeiroQuadro();
    }
    if (this.interagindo) this.quadrosArrasto += 1;
    if (this.interagindo || this.voo) this.pedirQuadro();
  };

  private readonly aoComecarArrasto = (): void => {
    this.concluirVoo();
    this.interagindo = true;
    this.inicioArrasto = performance.now();
    this.quadrosArrasto = 0;
    this.pedirQuadro();
  };

  private readonly aoTerminarArrasto = (): void => {
    if (!this.interagindo) return;
    this.interagindo = false;
    this.msArrasto += performance.now() - this.inicioArrasto;
    this.quadrosMedidos += this.quadrosArrasto;
    if (this.acabamentoAtual !== 'fisico' || this.msArrasto < MS_PARA_JULGAR_ACABAMENTO) return;
    if ((this.quadrosMedidos * 1000) / this.msArrasto < QPS_MINIMO_FISICO) this.mudarAcabamento('simples');
  };

  private readonly aoApertar = (evento: PointerEvent): void => {
    this.toque = evento.isPrimary ? { id: evento.pointerId, x: evento.clientX, y: evento.clientY } : null;
    // O controle de órbita já tratou este evento (foi registrado antes) e só guardou onde o gesto
    // começou: o ponto de giro pode mudar aqui, antes do primeiro movimento.
    if (evento.isPrimary) this.ancorarPivo(evento.clientX, evento.clientY);
  };

  private readonly aoRolar = (evento: WheelEvent): void => {
    const agora = performance.now();
    const anterior = this.ultimaRolagem;
    this.ultimaRolagem = { quando: agora, x: evento.clientX, y: evento.clientY };
    // Dentro do mesmo gesto a distância ao ponto de giro acompanha a câmera: basta ancorar no começo.
    if (
      anterior &&
      agora - anterior.quando < MS_NOVO_GESTO_DE_ROLAGEM &&
      Math.hypot(evento.clientX - anterior.x, evento.clientY - anterior.y) < PX_NOVO_GESTO_DE_ROLAGEM
    ) {
      return;
    }
    this.ancorarPivo(evento.clientX, evento.clientY);
  };

  /**
   * Põe o ponto de giro na profundidade da superfície que a pessoa está olhando, sem mexer na
   * câmera: ele só anda ao longo do eixo do olhar. O controle de órbita mede o deslocamento da
   * vista e a aproximação pela distância até esse ponto; solto, ele se descola do modelo com o uso
   * e os gestos perdem o efeito (`pivo.ts`). Custa o mesmo lançamento de raio de uma seleção.
   */
  private ancorarPivo(clienteX: number, clienteY: number): void {
    this.concluirVoo();
    const area = this.canvas.getBoundingClientRect();
    if (area.width === 0 || area.height === 0) return;
    const visiveis = [...this.malhas.values()].filter((malha) => malha.visible);
    if (visiveis.length === 0) return;
    this.camera.updateMatrixWorld();
    const frente = this.camera.getWorldDirection(new Vector3());
    const profundidadeEm = (x: number, y: number): number | null => {
      const atingido = this.atingidoEm(x, y, area, visiveis);
      return atingido ? atingido.point.sub(this.camera.position).dot(frente) : null;
    };
    const sobOCursor = profundidadeEm(clienteX, clienteY);
    const amostras: number[] = [];
    let aoCentroVisivel: number | null = null;
    if (sobOCursor === null) {
      for (const [fracaoX, fracaoY] of AMOSTRAS_DO_PIVO) {
        const profundidade = profundidadeEm(area.left + fracaoX * area.width, area.top + fracaoY * area.height);
        if (profundidade !== null) amostras.push(profundidade);
      }
      if (amostras.length === 0) {
        const caixa = new Box3();
        const parcial = new Box3();
        for (const malha of visiveis) {
          const limites = malha.geometry.boundingBox;
          if (limites) caixa.union(parcial.copy(limites).applyMatrix4(malha.matrixWorld));
        }
        if (!caixa.isEmpty()) aoCentroVisivel = caixa.getCenter(new Vector3()).distanceTo(this.camera.position);
      }
    }
    const profundidade = profundidadeDoPivo({
      sobOCursor,
      amostras,
      aoCentroVisivel,
      minima: this.controles.minDistance,
      maxima: this.controles.maxDistance,
    });
    if (profundidade === null) return;
    this.controles.target.copy(this.camera.position).addScaledVector(frente, profundidade);
    this.controles.update();
  }

  /** O que o raio lançado da câmera por um ponto da tela atinge primeiro, entre as malhas dadas. */
  private atingidoEm(clienteX: number, clienteY: number, area: DOMRect, visiveis: Mesh[]): Intersection | undefined {
    const ponto = new Vector2(
      ((clienteX - area.left) / area.width) * 2 - 1,
      -((clienteY - area.top) / area.height) * 2 + 1,
    );
    this.raio.setFromCamera(ponto, this.camera);
    const atingidos = this.raio.intersectObjects(visiveis, false);
    // No raio X, o que está em destaque ganha do translúcido que estiver na frente dele.
    return atingidos.find((a) => this.destacadas.has(a.object.name)) ?? atingidos[0];
  }

  private readonly aoCancelarToque = (): void => {
    this.toque = null;
  };

  /** Toque curto e parado seleciona; arrasto é da órbita e não seleciona nada. */
  private readonly aoSoltar = (evento: PointerEvent): void => {
    const toque = this.toque;
    this.toque = null;
    if (!toque || toque.id !== evento.pointerId) return;
    if (Math.hypot(evento.clientX - toque.x, evento.clientY - toque.y) > TOLERANCIA_CLIQUE_PX) return;
    const area = this.canvas.getBoundingClientRect();
    if (area.width === 0 || area.height === 0) return;
    const visiveis = [...this.malhas.values()].filter((malha) => malha.visible);
    const atingido = this.atingidoEm(evento.clientX, evento.clientY, area, visiveis);
    this.opcoes.aoSelecionar(atingido ? atingido.object.name : null);
  };

  private readonly aoPerderContexto = (evento: Event): void => {
    evento.preventDefault();
    this.voo = null;
    this.opcoes.aoPerderContexto();
  };
}
