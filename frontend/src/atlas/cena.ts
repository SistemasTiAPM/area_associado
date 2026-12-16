import {
  Box3,
  DirectionalLight,
  Group,
  HemisphereLight,
  type Material,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Cena 3D do atlas de anatomia (ADR-0028). É o ÚNICO arquivo que importa `three`: a página
 * conversa com esta classe e os testes unitários a substituem (o jsdom não tem WebGL).
 *
 * Regras que este arquivo cumpre:
 * - CSP sem afrouxar (ADR-0013): GLB sem textura e sem extensão de compressão, então o
 *   carregador não cria `blob:` nem usa WebAssembly; nenhum estilo inline (o tamanho do
 *   canvas vem do CSS: `setSize(..., false)`).
 * - Bateria e fluidez: desenha sob demanda. Só há laço de quadros enquanto o associado
 *   arrasta o modelo; parado, a cena não consome nada.
 * - Sem movimento automático: a câmera só se move por ação de quem usa.
 * - Memória: geometrias e materiais são liberados ao desligar um sistema e ao sair da página.
 */

export type SuporteWebgl = '2' | '1' | 'ausente';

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
  /** Toque ou clique numa estrutura (id FMA) ou no vazio (`null`). */
  aoSelecionar: (id: string | null) => void;
  aoPerderContexto: () => void;
  /** Chamado uma vez, no primeiro quadro desenhado com algum sistema na cena. */
  aoPrimeiroQuadro: () => void;
}

export interface Fluidez {
  /** Quadros por segundo durante o arrasto; `null` enquanto houver pouco tempo medido. */
  qps: number | null;
  /** Tempo de arrasto já medido, em milissegundos. */
  ms: number;
}

interface SistemaNaCena {
  grupo: Group;
  material: MeshLambertMaterial;
  malhas: Mesh[];
  triangulos: number;
}

const CAMPO_DE_VISAO = 35;
const RAZAO_PIXEL_MAXIMA = 2;
const FOLGA_ENQUADRE = 1.2;
const TOLERANCIA_CLIQUE_PX = 6;
const MS_MINIMO_FLUIDEZ = 1000;
const EIXO_VERTICAL = new Vector3(0, 1, 0);
const DIRECAO_FRENTE = new Vector3(0, 0.08, 1).normalize();

export class CenaAtlas {
  private readonly opcoes: OpcoesCena;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderizador: WebGLRenderer;
  private readonly cena = new Scene();
  private readonly camera = new PerspectiveCamera(CAMPO_DE_VISAO, 1, 0.01, 100);
  private readonly controles: OrbitControls;
  private readonly carregador = new GLTFLoader();
  private readonly raio = new Raycaster();
  private readonly materialSelecao: MeshLambertMaterial;
  private readonly sistemas = new Map<string, SistemaNaCena>();
  private readonly malhas = new Map<string, Mesh>();
  private readonly sistemaDaMalha = new Map<string, string>();

  private selecionada: string | null = null;
  private quadroPedido = 0;
  private interagindo = false;
  private destruida = false;
  private primeiroQuadroAvisado = false;
  private inicioArrasto = 0;
  private quadrosArrasto = 0;
  private msArrasto = 0;
  private quadrosMedidos = 0;
  private toque: { id: number; x: number; y: number } | null = null;

  constructor(opcoes: OpcoesCena) {
    this.opcoes = opcoes;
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

    this.cena.add(new HemisphereLight(0xffffff, 0x5b6b73, 1.25));
    const frontal = new DirectionalLight(0xffffff, 1.7);
    frontal.position.set(0.4, 0.9, 1);
    this.camera.add(frontal);
    this.cena.add(this.camera);

    this.materialSelecao = new MeshLambertMaterial({ color: opcoes.corSelecao, emissive: opcoes.corSelecao, emissiveIntensity: 0.25 });

    this.controles = new OrbitControls(this.camera, canvas);
    this.controles.enableDamping = false;
    this.controles.zoomToCursor = true;
    this.controles.addEventListener('change', this.pedirQuadro);
    this.controles.addEventListener('start', this.aoComecarArrasto);
    this.controles.addEventListener('end', this.aoTerminarArrasto);

    canvas.addEventListener('pointerdown', this.aoApertar);
    canvas.addEventListener('pointerup', this.aoSoltar);
    canvas.addEventListener('pointercancel', this.aoCancelarToque);
    canvas.addEventListener('webglcontextlost', this.aoPerderContexto);
    canvas.addEventListener('webglcontextrestored', this.pedirQuadro);

    this.camera.position.copy(DIRECAO_FRENTE).multiplyScalar(3);
    this.redimensionar();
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
    this.removerSistema(sistema);

    const material = new MeshLambertMaterial({ color: this.opcoes.corDoSistema(sistema) });
    for (const malha of malhas) {
      const geometria = malha.geometry;
      // As normais não vêm no arquivo (economia de transferência): calculadas aqui, uma vez.
      geometria.computeVertexNormals();
      geometria.computeBoundingBox();
      geometria.computeBoundingSphere();
      malha.material = malha.name === this.selecionada ? this.materialSelecao : material;
      malha.matrixAutoUpdate = false;
      malha.updateMatrix();
      const indice = geometria.getIndex();
      triangulos += (indice ? indice.count : geometria.getAttribute('position').count) / 3;
      this.malhas.set(malha.name, malha);
      this.sistemaDaMalha.set(malha.name, sistema);
    }
    grupo.updateMatrixWorld(true);
    this.cena.add(grupo);
    this.sistemas.set(sistema, { grupo, material, malhas, triangulos: Math.round(triangulos) });
    this.pedirQuadro();
    return Math.round(triangulos);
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

  selecionar(id: string | null): void {
    if (this.selecionada !== null) {
      const anterior = this.malhas.get(this.selecionada);
      const sistema = this.sistemaDaMalha.get(this.selecionada);
      const material = sistema ? this.sistemas.get(sistema)?.material : undefined;
      if (anterior && material) anterior.material = material;
    }
    this.selecionada = id;
    const atual = id === null ? undefined : this.malhas.get(id);
    if (atual) atual.material = this.materialSelecao;
    this.pedirQuadro();
  }

  /** Enquadra uma estrutura ou, sem id, tudo o que está visível; mantém a direção do olhar. */
  enquadrar(id?: string, deFrente = false): void {
    const caixa = new Box3();
    const parcial = new Box3();
    const alvos = id === undefined ? [...this.malhas.values()].filter((m) => m.visible) : [this.malhas.get(id)];
    for (const malha of alvos) {
      const limites = malha?.geometry.boundingBox;
      if (!malha || !limites) continue;
      caixa.union(parcial.copy(limites).applyMatrix4(malha.matrixWorld));
    }
    if (caixa.isEmpty()) return;
    const esfera = caixa.getBoundingSphere(new Sphere());
    const raio = Math.max(esfera.radius, 0.01);
    const vertical = (this.camera.fov * Math.PI) / 360;
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distancia = (raio * FOLGA_ENQUADRE) / Math.sin(Math.min(vertical, horizontal));
    const direcao = deFrente
      ? DIRECAO_FRENTE.clone()
      : this.camera.position.clone().sub(this.controles.target).normalize();
    if (direcao.lengthSq() === 0) direcao.copy(DIRECAO_FRENTE);
    this.controles.target.copy(esfera.center);
    this.camera.position.copy(esfera.center).addScaledVector(direcao, distancia);
    this.camera.near = Math.max(distancia / 200, 0.001);
    this.camera.far = distancia * 50 + raio * 4;
    this.camera.updateProjectionMatrix();
    this.controles.minDistance = raio * 0.05;
    this.controles.maxDistance = Math.max(distancia * 6, 8);
    this.controles.update();
    this.pedirQuadro();
  }

  /** Gira a câmera em torno do alvo (controle por botão, equivalente ao arrasto). */
  girar(graus: number): void {
    const afastamento = this.camera.position.clone().sub(this.controles.target);
    afastamento.applyAxisAngle(EIXO_VERTICAL, (graus * Math.PI) / 180);
    this.camera.position.copy(this.controles.target).add(afastamento);
    this.controles.update();
    this.pedirQuadro();
  }

  /** Aproxima (fator < 1) ou afasta (fator > 1) a câmera do alvo, dentro dos limites. */
  aproximar(fator: number): void {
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
    if (this.quadroPedido !== 0) cancelAnimationFrame(this.quadroPedido);
    const canvas = this.canvas;
    canvas.removeEventListener('pointerdown', this.aoApertar);
    canvas.removeEventListener('pointerup', this.aoSoltar);
    canvas.removeEventListener('pointercancel', this.aoCancelarToque);
    canvas.removeEventListener('webglcontextlost', this.aoPerderContexto);
    canvas.removeEventListener('webglcontextrestored', this.pedirQuadro);
    this.controles.dispose();
    for (const sistema of [...this.sistemas.keys()]) this.removerSistema(sistema);
    this.materialSelecao.dispose();
    this.renderizador.dispose();
    // Devolve o contexto WebGL já: numa SPA a página sai sem a aba fechar.
    this.renderizador.forceContextLoss();
    canvas.remove();
  }

  private readonly pedirQuadro = (): void => {
    if (this.destruida || this.quadroPedido !== 0) return;
    this.quadroPedido = requestAnimationFrame(this.desenhar);
  };

  private readonly desenhar = (): void => {
    this.quadroPedido = 0;
    if (this.destruida) return;
    this.renderizador.render(this.cena, this.camera);
    if (!this.primeiroQuadroAvisado && this.sistemas.size > 0) {
      this.primeiroQuadroAvisado = true;
      this.opcoes.aoPrimeiroQuadro();
    }
    if (this.interagindo) {
      this.quadrosArrasto += 1;
      this.pedirQuadro();
    }
  };

  private readonly aoComecarArrasto = (): void => {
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
  };

  private readonly aoApertar = (evento: PointerEvent): void => {
    this.toque = evento.isPrimary ? { id: evento.pointerId, x: evento.clientX, y: evento.clientY } : null;
  };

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
    const ponto = new Vector2(
      ((evento.clientX - area.left) / area.width) * 2 - 1,
      -((evento.clientY - area.top) / area.height) * 2 + 1,
    );
    this.raio.setFromCamera(ponto, this.camera);
    const visiveis = [...this.malhas.values()].filter((malha) => malha.visible);
    const atingido = this.raio.intersectObjects(visiveis, false)[0];
    this.opcoes.aoSelecionar(atingido ? atingido.object.name : null);
  };

  private readonly aoPerderContexto = (evento: Event): void => {
    evento.preventDefault();
    this.opcoes.aoPerderContexto();
  };
}
