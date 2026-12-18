#!/usr/bin/env node
/**
 * Pipeline do atlas de anatomia, etapa 2 de 2 (ADR-0028, ADR-0031): malhas.
 *
 * São dois corpos. Para cada um, lê o plano gravado por `preparar.py` e grava, para cada sistema
 * e nível de detalhe, um GLB com um nó por estrutura (nome = identificador da estrutura). Por
 * estrutura: junta as peças, solda vértices, simplifica e quantiza as posições
 * (KHR_mesh_quantization).
 *
 *   - masculino: `.cache/plano.json` + malhas OBJ do BodyParts3D (`.cache/obj/`);
 *     arquivos `<sistema>-<nível>.glb`.
 *   - feminino: `.cache/plano-fem.json` + o GLB do HuBMAP (`.cache/hra/`), lido direto do arquivo,
 *     peça a peça, com a transformação de cada nó aplicada; arquivos `fem-<sistema>-<nível>.glb`.
 *     Estrutura muito densa na origem tem teto de triângulos por nível (`TETO_FEM`).
 *
 * O que NÃO sai no arquivo, de propósito: normais (o navegador recalcula), materiais e texturas
 * (a cor é do sistema, aplicada na tela) e qualquer extensão de compressão (Draco e meshopt
 * exigiriam WebAssembly ou `blob:`, que a CSP da área não aceita — ADR-0013).
 *
 * Por fim grava `manifesto.json` (versão 3: uma entrada por corpo, com arquivo, sha256, bytes e
 * triângulos) e os relatórios `relatorio-malhas.json` e `relatorio-malhas-fem.json`.
 *
 * `--corpo m|f` converte só as malhas daquele corpo; as do outro são conferidas contra o
 * manifesto que já existe. `--so-dados` não converte malha nenhuma: confere os GLB do manifesto
 * (tamanho e sha256) e só atualiza as entradas dos arquivos de dados. É o caminho de quando muda
 * nome ou texto, que é o caso comum.
 *
 * Uso: node converter.mjs [--saida DIR] [--corpo m|f] [--so-dados]
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';

import { Document, Logger, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { prune, quantize, simplify, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(RAIZ, '.cache');
const SAIDA_PADRAO = path.resolve(RAIZ, '..', '..', 'frontend', 'public', 'atlas');
const MANIFESTO_ESPERADO = path.resolve(RAIZ, '..', '..', 'frontend', 'atlas-esperado.json');

/**
 * Níveis de detalhe. `proporcao` é a fração de vértices que a simplificação tenta manter;
 * `erro` é o desvio máximo aceito, como fração do raio da própria estrutura (o que protege as
 * estruturas pequenas, como ramos de vasos, de virarem um borrão).
 */
const NIVEIS = [
  { id: 'leve', proporcao: 0.12, erro: 0.012, bits: 12 },
  { id: 'detalhado', proporcao: 0.4, erro: 0.003, bits: 14 },
];

/**
 * Corpo feminino: teto de triângulos por estrutura em cada nível. A fonte tem peças muito mais
 * densas do que precisam (a gengiva tem 800 mil triângulos); sem teto, elas tomariam o orçamento
 * de triângulos do aparelho sem acrescentar detalhe visível. O erro aceito sobe junto, senão a
 * simplificação para antes de chegar ao teto.
 */
const TETO_FEM = { leve: 36_000, detalhado: 120_000 };
const ERRO_COM_TETO = 0.01;

const CORPOS = [
  {
    id: 'm',
    plano: 'plano.json',
    prefixo: '',
    glb: /^[a-z]{3,16}-[a-z]{3,12}\.glb$/,
    dados: { indice: 'indice.json', termos: 'termos-pt.json', descricoes: 'descricoes-pt.json' },
  },
  {
    id: 'f',
    plano: 'plano-fem.json',
    prefixo: 'fem-',
    glb: /^fem-[a-z]{3,16}-[a-z]{3,12}\.glb$/,
    dados: { indice: 'indice-fem.json', termos: 'termos-pt-fem.json', descricoes: 'descricoes-pt-fem.json' },
  },
];

const ID_SISTEMA = /^[a-z]{3,16}$/;
const ID_ESTRUTURA = /^FMA\d{1,7}$/;
const ID_ESTRUTURA_FEM = /^(?:FMA\d{1,7}|UBERON\d{7})$/;
const NOME_OBJ = /^FJ\d{1,6}M?\.obj$/;
const NOME_NO_GLB = /^[A-Za-z][A-Za-z0-9_]{0,95}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const VERSAO_MANIFESTO = 3;
const MILIMETRO = 0.001;
const TETO_VERTICES_ESTRUTURA = 4_000_000;
const TETO_JSON_GLB = 64 * 1024 * 1024;

class ErroPipeline extends Error {}

function sha256(dados) {
  return createHash('sha256').update(dados).digest('hex');
}

/**
 * Lê um OBJ do BodyParts3D (linhas `v` e `f`; normais e grupos são ignorados) e acrescenta
 * a geometria aos acumuladores. O BodyParts3D usa milímetros com Z para cima; o glTF usa
 * metros com Y para cima: (x, y, z) -> (x, z, -y), uma rotação, que preserva o sentido das faces.
 */
function lerObj(texto, nome, posicoes, indices) {
  const base = posicoes.length / 3;
  let vertices = 0;
  let inicio = 0;
  const tamanho = texto.length;
  while (inicio < tamanho) {
    let fim = texto.indexOf('\n', inicio);
    if (fim === -1) fim = tamanho;
    const primeiro = texto.charCodeAt(inicio);
    const segundo = texto.charCodeAt(inicio + 1);
    if (primeiro === 118 /* v */ && segundo === 32) {
      const campos = texto.slice(inicio + 2, fim).trim().split(/\s+/);
      const x = Number(campos[0]);
      const y = Number(campos[1]);
      const z = Number(campos[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new ErroPipeline(`${nome}: vértice inválido.`);
      }
      posicoes.push(x * MILIMETRO, z * MILIMETRO, -y * MILIMETRO);
      vertices += 1;
    } else if (primeiro === 102 /* f */ && segundo === 32) {
      const campos = texto.slice(inicio + 2, fim).trim().split(/\s+/);
      if (campos.length < 3) throw new ErroPipeline(`${nome}: face com menos de 3 vértices.`);
      const face = new Array(campos.length);
      for (let i = 0; i < campos.length; i += 1) {
        const barra = campos[i].indexOf('/');
        const bruto = Number(barra === -1 ? campos[i] : campos[i].slice(0, barra));
        if (!Number.isInteger(bruto) || bruto === 0) throw new ErroPipeline(`${nome}: índice de face inválido.`);
        // Índice positivo conta do início (base 1); negativo conta do último vértice lido.
        const local = bruto > 0 ? bruto - 1 : vertices + bruto;
        if (local < 0 || local >= vertices) throw new ErroPipeline(`${nome}: face aponta para vértice inexistente.`);
        face[i] = base + local;
      }
      for (let i = 1; i < face.length - 1; i += 1) indices.push(face[0], face[i], face[i + 1]);
    }
    inicio = fim + 1;
  }
  if (vertices === 0) throw new ErroPipeline(`${nome}: nenhum vértice.`);
}

async function geometriaDaEstrutura(estrutura, pastaObj) {
  const posicoes = [];
  const indices = [];
  for (const nome of estrutura.objs) {
    if (!NOME_OBJ.test(nome)) throw new ErroPipeline(`Nome de malha inesperado no plano: ${nome}`);
    lerObj(await readFile(path.join(pastaObj, nome), 'latin1'), nome, posicoes, indices);
    if (posicoes.length / 3 > TETO_VERTICES_ESTRUTURA) throw new ErroPipeline(`${estrutura.id}: malha grande demais.`);
  }
  if (indices.length === 0) throw new ErroPipeline(`${estrutura.id}: nenhuma face.`);
  return { posicoes: new Float32Array(posicoes), indices: new Uint32Array(indices) };
}

function contar(documento) {
  let triangulos = 0;
  let vertices = 0;
  const vazias = [];
  for (const malha of documento.getRoot().listMeshes()) {
    let daMalha = 0;
    for (const primitiva of malha.listPrimitives()) {
      const indices = primitiva.getIndices();
      const posicao = primitiva.getAttribute('POSITION');
      daMalha += (indices ? indices.getCount() : posicao.getCount()) / 3;
      vertices += posicao.getCount();
    }
    if (daMalha < 1) vazias.push(malha.getName());
    triangulos += daMalha;
  }
  return { triangulos: Math.round(triangulos), vertices, vazias };
}

function novoDocumento() {
  const documento = new Document();
  documento.setLogger(new Logger(Logger.Verbosity.WARN));
  return documento;
}

/** Acrescenta ao documento um nó com a malha da estrutura (nome = identificador). */
function acrescentarEstrutura(documento, buffer, cena, id, posicoes, indices) {
  const primitiva = documento
    .createPrimitive()
    .setAttribute('POSITION', documento.createAccessor().setType('VEC3').setArray(posicoes).setBuffer(buffer))
    .setIndices(documento.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer));
  cena.addChild(documento.createNode(id).setMesh(documento.createMesh(id).addPrimitive(primitiva)));
}

/** Confere o que vai para o arquivo e grava o GLB em memória. */
async function fecharGlb(documento, rotulo, estruturas, io) {
  const depois = contar(documento);
  if (depois.vazias.length > 0) {
    throw new ErroPipeline(`${rotulo}: estruturas sem triângulo após simplificar: ${depois.vazias.slice(0, 5)}`);
  }
  const nos = documento.getRoot().listNodes().filter((no) => no.getMesh());
  if (nos.length !== estruturas) throw new ErroPipeline(`${rotulo}: ${nos.length} nós para ${estruturas} estruturas.`);
  const extensoes = documento.getRoot().listExtensionsUsed().map((e) => e.extensionName);
  if (extensoes.some((nome) => nome !== 'KHR_mesh_quantization')) {
    throw new ErroPipeline(`${rotulo}: extensão não permitida no GLB: ${extensoes}`);
  }
  return { glb: Buffer.from(await io.writeBinary(documento)), depois };
}

async function converterSistema(sistema, geometrias, nivel, io) {
  const documento = novoDocumento();
  const buffer = documento.createBuffer();
  const cena = documento.createScene('atlas');
  for (const estrutura of sistema.estruturas) {
    const { posicoes, indices } = geometrias.get(estrutura.id);
    acrescentarEstrutura(documento, buffer, cena, estrutura.id, posicoes.slice(), indices.slice());
  }
  const antes = contar(documento);
  await documento.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: nivel.proporcao, error: nivel.erro }),
    quantize({ quantizePosition: nivel.bits, quantizationVolume: 'mesh' }),
    prune(),
  );
  const { glb, depois } = await fecharGlb(documento, `${sistema.id}/${nivel.id}`, sistema.estruturas.length, io);
  return { glb, antes, depois };
}

async function lerJson(caminho) {
  return JSON.parse(await readFile(caminho, 'utf8'));
}

async function descreverArquivo(pasta, nome) {
  const dados = await readFile(path.join(pasta, nome));
  return { arquivo: nome, sha: sha256(dados).slice(0, 16), bytes: dados.length };
}

/** Arquivos de dados de um corpo no manifesto: os mesmos três, na conversão e no `--so-dados`. */
async function descreverDados(saida, corpo) {
  return {
    indice: await descreverArquivo(saida, corpo.dados.indice),
    termos: await descreverArquivo(saida, corpo.dados.termos),
    descricoes: await descreverArquivo(saida, corpo.dados.descricoes),
  };
}

/** Acumulador do relatório de malhas de um corpo e dos totais por nível. */
function novoRelatorio() {
  return {
    relatorio: { niveis: NIVEIS, sistemas: {}, total: {} },
    totais: Object.fromEntries(NIVEIS.map((n) => [n.id, { bytes: 0, gzip: 0, brotli: 0, triangulos: 0, vertices: 0 }])),
    triangulosOrigem: 0,
  };
}

/** Grava o GLB de um sistema e nível e devolve a entrada dele no manifesto. */
async function gravarGlb(saida, nome, glb, estruturas, antes, depois, nivel, sistemaId, acumulado) {
  await writeFile(path.join(saida, nome), glb);
  const gzip = gzipSync(glb, { level: 6 }).length;
  const brotli = brotliCompressSync(glb, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } }).length;
  acumulado.relatorio.sistemas[sistemaId] ??= {};
  acumulado.relatorio.sistemas[sistemaId][nivel.id] = {
    estruturas,
    triangulos_origem: antes.triangulos,
    triangulos: depois.triangulos,
    vertices: depois.vertices,
    bytes: glb.length,
    gzip,
    brotli,
  };
  const total = acumulado.totais[nivel.id];
  total.bytes += glb.length;
  total.gzip += gzip;
  total.brotli += brotli;
  total.triangulos += depois.triangulos;
  total.vertices += depois.vertices;
  if (nivel === NIVEIS[0]) acumulado.triangulosOrigem += antes.triangulos;
  console.log(
    `${nome}: ${estruturas} estruturas, ${antes.triangulos} -> ${depois.triangulos} triângulos, ` +
      `${(glb.length / 1048576).toFixed(2)} MB (gzip ${(gzip / 1048576).toFixed(2)} MB)`,
  );
  return { arquivo: nome, sha: sha256(glb).slice(0, 16), bytes: glb.length, triangulos: depois.triangulos };
}

async function fecharRelatorio(acumulado, nome, rotulo, extras = {}) {
  acumulado.relatorio.total = { triangulos_origem: acumulado.triangulosOrigem, ...acumulado.totais };
  await writeFile(path.join(RAIZ, nome), `${JSON.stringify({ ...acumulado.relatorio, ...extras }, null, 2)}\n`);
  for (const nivel of NIVEIS) {
    const t = acumulado.totais[nivel.id];
    console.log(
      `TOTAL ${rotulo} ${nivel.id}: ${t.triangulos} triângulos, ${(t.bytes / 1048576).toFixed(1)} MB ` +
        `(gzip ${(t.gzip / 1048576).toFixed(1)} MB, brotli ${(t.brotli / 1048576).toFixed(1)} MB)`,
    );
  }
}

/** GLB de execução anterior deste corpo que não pertence mais ao plano sai da pasta. */
async function limparSobras(saida, corpo, gravados) {
  for (const nome of await readdir(saida)) {
    if (corpo.glb.test(nome) && !gravados.has(nome)) await rm(path.join(saida, nome));
  }
}

function nomesDoIndice(indice) {
  return new Map(indice.sistemas.map((s) => [s.id, s.nome]));
}

// --------------------------------------------------------------------------- corpo masculino

async function converterMasculino(saida, corpo, io) {
  const plano = await lerJson(path.join(CACHE, corpo.plano));
  const pastaObj = path.join(CACHE, 'obj');
  const nomes = nomesDoIndice(await lerJson(path.join(saida, corpo.dados.indice)));

  const gravados = new Set();
  const sistemas = [];
  const acumulado = novoRelatorio();

  for (const sistema of plano.sistemas) {
    if (!ID_SISTEMA.test(sistema.id) || !nomes.has(sistema.id)) throw new ErroPipeline(`Sistema inesperado no plano: ${sistema.id}`);
    const geometrias = new Map();
    for (const estrutura of sistema.estruturas) {
      if (!ID_ESTRUTURA.test(estrutura.id)) throw new ErroPipeline(`Estrutura inesperada no plano: ${estrutura.id}`);
      geometrias.set(estrutura.id, await geometriaDaEstrutura(estrutura, pastaObj));
    }
    const arquivos = {};
    for (const nivel of NIVEIS) {
      const { glb, antes, depois } = await converterSistema(sistema, geometrias, nivel, io);
      const nome = `${corpo.prefixo}${sistema.id}-${nivel.id}.glb`;
      arquivos[nivel.id] = await gravarGlb(saida, nome, glb, sistema.estruturas.length, antes, depois, nivel, sistema.id, acumulado);
      gravados.add(nome);
    }
    sistemas.push({ id: sistema.id, nome: nomes.get(sistema.id), estruturas: sistema.estruturas.length, arquivos });
  }

  await limparSobras(saida, corpo, gravados);
  await fecharRelatorio(acumulado, 'relatorio-malhas.json', 'masculino');
  return sistemas;
}

// --------------------------------------------------------------------------- corpo feminino

/**
 * Abre o GLB do HuBMAP sem carregá-lo: confere tamanho e sha256 contra o plano, lê o bloco JSON
 * e guarda onde começa o bloco binário. A geometria é lida depois, peça a peça, direto do arquivo.
 */
async function abrirGlbHra(descricao) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(descricao?.arquivo ?? '') || !SHA256.test(descricao?.sha256 ?? '')) {
    throw new ErroPipeline('plano-fem.json: descrição do GLB fora do formato.');
  }
  const caminho = path.join(CACHE, 'hra', descricao.arquivo);
  const resumo = createHash('sha256');
  try {
    for await (const bloco of createReadStream(caminho)) resumo.update(bloco);
  } catch (falha) {
    if (falha?.code === 'ENOENT') throw new ErroPipeline(`GLB do HuBMAP ausente (${caminho}): rode o preparar.py sem --sem-malhas.`);
    throw falha;
  }
  if (resumo.digest('hex') !== descricao.sha256) throw new ErroPipeline('GLB do HuBMAP: sha256 não confere com o plano.');

  const arquivo = await open(caminho, 'r');
  try {
    const { size: tamanho } = await arquivo.stat();
    const inicio = Buffer.alloc(20);
    await lerExato(arquivo, inicio, 0);
    if (inicio.readUInt32LE(0) !== 0x46546c67 || inicio.readUInt32LE(4) !== 2 || inicio.readUInt32LE(8) !== tamanho) {
      throw new ErroPipeline('GLB do HuBMAP: não é um GLB do glTF 2.0 íntegro.');
    }
    const tamanhoJson = inicio.readUInt32LE(12);
    if (inicio.readUInt32LE(16) !== 0x4e4f534a || tamanhoJson === 0 || tamanhoJson > TETO_JSON_GLB || 28 + tamanhoJson > tamanho) {
      throw new ErroPipeline('GLB do HuBMAP: bloco JSON fora do esperado.');
    }
    const textoJson = Buffer.alloc(tamanhoJson);
    await lerExato(arquivo, textoJson, 20);
    const json = JSON.parse(textoJson.toString('utf8'));
    const cabecalhoBinario = Buffer.alloc(8);
    await lerExato(arquivo, cabecalhoBinario, 20 + tamanhoJson);
    const binTamanho = cabecalhoBinario.readUInt32LE(0);
    const binInicio = 28 + tamanhoJson;
    if (cabecalhoBinario.readUInt32LE(4) !== 0x004e4942 || binInicio + binTamanho > tamanho) {
      throw new ErroPipeline('GLB do HuBMAP: bloco binário fora do esperado.');
    }
    if ((json.extensionsUsed ?? []).length > 0 || (json.extensionsRequired ?? []).length > 0) {
      throw new ErroPipeline('GLB do HuBMAP: usa extensão do glTF; o pipeline só lê o formato básico.');
    }
    const buffers = json.buffers ?? [];
    if (buffers.length !== 1 || buffers[0].uri !== undefined || !(buffers[0].byteLength <= binTamanho)) {
      throw new ErroPipeline('GLB do HuBMAP: esperado um único buffer, dentro do próprio arquivo.');
    }
    if (!Array.isArray(json.nodes) || !Array.isArray(json.meshes) || !Array.isArray(json.accessors) || !Array.isArray(json.bufferViews)) {
      throw new ErroPipeline('GLB do HuBMAP: bloco JSON sem nós, malhas ou acessores.');
    }
    const pai = new Array(json.nodes.length).fill(-1);
    json.nodes.forEach((no, indice) => {
      for (const filho of no.children ?? []) {
        if (!Number.isInteger(filho) || filho < 0 || filho >= pai.length || pai[filho] !== -1) {
          throw new ErroPipeline('GLB do HuBMAP: árvore de nós inválida.');
        }
        pai[filho] = indice;
      }
    });
    return { arquivo, json, binInicio, binTamanho: buffers[0].byteLength, pai, mundo: new Map() };
  } catch (falha) {
    await arquivo.close();
    throw falha;
  }
}

async function lerExato(arquivo, destino, posicao) {
  const { bytesRead } = await arquivo.read(destino, 0, destino.length, posicao);
  if (bytesRead !== destino.length) throw new ErroPipeline('GLB do HuBMAP: leitura incompleta.');
}

const TIPOS_DE_COMPONENTE = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

/** Lê um acessor do bloco binário (sem `sparse`), respeitando o passo do bufferView. */
async function lerAcessor(glb, indice, tipo, componentesAceitos) {
  const acessor = glb.json.accessors[indice];
  const vista = acessor ? glb.json.bufferViews[acessor.bufferView] : undefined;
  if (
    !acessor || !vista || acessor.sparse !== undefined || acessor.type !== tipo || acessor.normalized === true ||
    !componentesAceitos.includes(acessor.componentType) || (vista.buffer ?? 0) !== 0 ||
    !Number.isInteger(acessor.count) || acessor.count <= 0 || acessor.count > 3 * TETO_VERTICES_ESTRUTURA
  ) {
    throw new ErroPipeline(`GLB do HuBMAP: acessor ${indice} fora do esperado.`);
  }
  const Tipo = TIPOS_DE_COMPONENTE[acessor.componentType];
  const componentes = tipo === 'VEC3' ? 3 : 1;
  const elemento = Tipo.BYTES_PER_ELEMENT * componentes;
  const passo = vista.byteStride ?? elemento;
  const inicioDaVista = vista.byteOffset ?? 0;
  const inicio = inicioDaVista + (acessor.byteOffset ?? 0);
  const bytes = passo * (acessor.count - 1) + elemento;
  if (
    !Number.isInteger(passo) || passo < elemento || !Number.isInteger(inicio) || inicio < inicioDaVista ||
    !Number.isInteger(vista.byteLength) || inicio + bytes > inicioDaVista + vista.byteLength ||
    inicioDaVista + vista.byteLength > glb.binTamanho
  ) {
    throw new ErroPipeline(`GLB do HuBMAP: acessor ${indice} aponta para fora do buffer.`);
  }
  const bruto = Buffer.alloc(bytes);
  await lerExato(glb.arquivo, bruto, glb.binInicio + inicio);
  const saida = new Tipo(acessor.count * componentes);
  const destino = Buffer.from(saida.buffer);
  // glTF é little-endian, como as arquiteturas em que o pipeline roda: os bytes entram como estão.
  if (passo === elemento) {
    bruto.copy(destino);
  } else {
    for (let i = 0; i < acessor.count; i += 1) bruto.copy(destino, i * elemento, i * passo, i * passo + elemento);
  }
  return saida;
}

/** Matriz local do nó (4x4 em ordem de coluna, como no glTF): `matrix` ou translação·rotação·escala. */
function matrizLocal(no) {
  if (no.matrix !== undefined) {
    if (!Array.isArray(no.matrix) || no.matrix.length !== 16 || !no.matrix.every(Number.isFinite)) {
      throw new ErroPipeline(`GLB do HuBMAP: matriz inválida em ${no.name}.`);
    }
    return Float64Array.from(no.matrix);
  }
  const [tx, ty, tz] = no.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = no.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = no.scale ?? [1, 1, 1];
  if (![tx, ty, tz, qx, qy, qz, qw, sx, sy, sz].every(Number.isFinite)) {
    throw new ErroPipeline(`GLB do HuBMAP: transformação inválida em ${no.name}.`);
  }
  const xx = qx * qx, yy = qy * qy, zz = qz * qz;
  const xy = qx * qy, xz = qx * qz, yz = qy * qz;
  const wx = qw * qx, wy = qw * qy, wz = qw * qz;
  return Float64Array.from([
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ]);
}

function multiplicar(a, b) {
  const saida = new Float64Array(16);
  for (let coluna = 0; coluna < 4; coluna += 1) {
    for (let linha = 0; linha < 4; linha += 1) {
      let soma = 0;
      for (let k = 0; k < 4; k += 1) soma += a[k * 4 + linha] * b[coluna * 4 + k];
      saida[coluna * 4 + linha] = soma;
    }
  }
  return saida;
}

/** Matriz do nó no espaço da cena: o produto das matrizes locais da raiz até ele. */
function matrizDoMundo(glb, indice) {
  const guardada = glb.mundo.get(indice);
  if (guardada) return guardada;
  const cadeia = [];
  for (let atual = indice; atual !== -1; atual = glb.pai[atual]) {
    cadeia.push(atual);
    if (cadeia.length > glb.pai.length) throw new ErroPipeline('GLB do HuBMAP: ciclo na árvore de nós.');
  }
  let matriz = null;
  for (let i = cadeia.length - 1; i >= 0; i -= 1) {
    const local = matrizLocal(glb.json.nodes[cadeia[i]]);
    matriz = matriz ? multiplicar(matriz, local) : local;
    glb.mundo.set(cadeia[i], matriz);
  }
  return matriz;
}

/** Geometria de uma peça (um nó com malha), já no espaço da cena: metros, Y para cima. */
async function geometriaDoNo(glb, indice, nome) {
  const no = glb.json.nodes[indice];
  if (!no || no.name !== nome || !NOME_NO_GLB.test(nome) || !Number.isInteger(no.mesh)) {
    throw new ErroPipeline(`GLB do HuBMAP: o nó ${indice} não é a peça ${nome} do plano.`);
  }
  const primitivas = glb.json.meshes[no.mesh]?.primitives;
  if (!Array.isArray(primitivas) || primitivas.length === 0) throw new ErroPipeline(`GLB do HuBMAP: ${nome} sem geometria.`);
  const m = matrizDoMundo(glb, indice);
  const espelhada = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;
  const partes = [];
  for (const primitiva of primitivas) {
    if ((primitiva.mode ?? 4) !== 4 || !Number.isInteger(primitiva.attributes?.POSITION)) {
      throw new ErroPipeline(`GLB do HuBMAP: ${nome} não é malha de triângulos.`);
    }
    const posicoes = await lerAcessor(glb, primitiva.attributes.POSITION, 'VEC3', [5126]);
    const vertices = posicoes.length / 3;
    const indices =
      primitiva.indices === undefined
        ? Uint32Array.from({ length: vertices }, (_, i) => i)
        : Uint32Array.from(await lerAcessor(glb, primitiva.indices, 'SCALAR', [5121, 5123, 5125]));
    if (indices.length % 3 !== 0) throw new ErroPipeline(`GLB do HuBMAP: ${nome} com índices que não fecham triângulos.`);
    for (let i = 0; i < indices.length; i += 1) {
      if (indices[i] >= vertices) throw new ErroPipeline(`GLB do HuBMAP: ${nome} aponta para vértice inexistente.`);
    }
    for (let i = 0; i < posicoes.length; i += 3) {
      const x = posicoes[i], y = posicoes[i + 1], z = posicoes[i + 2];
      posicoes[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
      posicoes[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      posicoes[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (!Number.isFinite(posicoes[i]) || !Number.isFinite(posicoes[i + 1]) || !Number.isFinite(posicoes[i + 2])) {
        throw new ErroPipeline(`GLB do HuBMAP: ${nome} com vértice inválido.`);
      }
    }
    if (espelhada) {
      // Transformação que espelha inverte o sentido das faces: troca dois vértices de cada triângulo.
      for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    }
    partes.push({ posicoes, indices });
  }
  return partes;
}

/** Junta as peças de uma estrutura numa geometria só. */
async function geometriaDaEstruturaFem(glb, estrutura) {
  const partes = [];
  for (const par of estrutura.nos) {
    if (!Array.isArray(par) || par.length !== 2) throw new ErroPipeline(`plano-fem.json: peça fora do formato em ${estrutura.id}.`);
    partes.push(...(await geometriaDoNo(glb, par[0], par[1])));
  }
  const vertices = partes.reduce((soma, parte) => soma + parte.posicoes.length / 3, 0);
  if (vertices > TETO_VERTICES_ESTRUTURA) throw new ErroPipeline(`${estrutura.id}: malha grande demais.`);
  const posicoes = new Float32Array(vertices * 3);
  const indices = new Uint32Array(partes.reduce((soma, parte) => soma + parte.indices.length, 0));
  let base = 0;
  let cursor = 0;
  for (const parte of partes) {
    posicoes.set(parte.posicoes, base * 3);
    for (let i = 0; i < parte.indices.length; i += 1) indices[cursor + i] = parte.indices[i] + base;
    base += parte.posicoes.length / 3;
    cursor += parte.indices.length;
  }
  if (indices.length === 0) throw new ErroPipeline(`${estrutura.id}: nenhuma face.`);
  return { posicoes, indices };
}

/**
 * Solda e simplifica uma estrutura sozinha, para a proporção poder ser a dela: a do nível ou, se
 * a peça for densa demais, a que a traz para o teto. Devolve a geometria e se o teto valeu.
 */
async function simplificarEstrutura(id, geometria, nivel) {
  const triangulos = geometria.indices.length / 3;
  const teto = TETO_FEM[nivel.id];
  const comTeto = triangulos * nivel.proporcao > teto;
  const documento = novoDocumento();
  acrescentarEstrutura(documento, documento.createBuffer(), documento.createScene('estrutura'), id, geometria.posicoes.slice(), geometria.indices.slice());
  await documento.transform(weld());
  const soldada = primitivaUnica(documento, id);
  const reserva = { posicoes: Float32Array.from(soldada.getAttribute('POSITION').getArray()), indices: Uint32Array.from(soldada.getIndices().getArray()) };
  await documento.transform(
    simplify({
      simplifier: MeshoptSimplifier,
      ratio: comTeto ? teto / triangulos : nivel.proporcao,
      error: comTeto ? Math.max(nivel.erro, ERRO_COM_TETO) : nivel.erro,
    }),
  );
  const malha = documento.getRoot().listMeshes()[0];
  const primitiva = malha?.listPrimitives()[0];
  const indices = primitiva?.getIndices();
  // Peça minúscula pode sumir na simplificação: nesse caso vale a soldada, sem simplificar.
  if (!primitiva || !indices || indices.getCount() < 3) return { ...reserva, comTeto: false, inteira: true };
  return {
    posicoes: Float32Array.from(primitiva.getAttribute('POSITION').getArray()),
    indices: Uint32Array.from(indices.getArray()),
    comTeto,
    inteira: false,
  };
}

function primitivaUnica(documento, id) {
  const primitivas = documento.getRoot().listMeshes().flatMap((malha) => malha.listPrimitives());
  if (primitivas.length !== 1 || !primitivas[0].getIndices()) throw new ErroPipeline(`${id}: malha inesperada depois de soldar.`);
  return primitivas[0];
}

async function converterFeminino(saida, corpo, io) {
  const plano = await lerJson(path.join(CACHE, corpo.plano));
  const nomes = nomesDoIndice(await lerJson(path.join(saida, corpo.dados.indice)));
  const glb = await abrirGlbHra(plano.glb);

  const gravados = new Set();
  const sistemas = [];
  const acumulado = novoRelatorio();
  const comTeto = [];
  const semSimplificar = [];
  try {
    const vistos = new Set();
    for (const sistema of plano.sistemas) {
      if (!ID_SISTEMA.test(sistema.id) || !nomes.has(sistema.id)) throw new ErroPipeline(`Sistema inesperado no plano: ${sistema.id}`);
      const geometrias = new Map();
      let triangulosOrigem = 0;
      for (const estrutura of sistema.estruturas) {
        if (!ID_ESTRUTURA_FEM.test(estrutura.id) || vistos.has(estrutura.id) || !Array.isArray(estrutura.nos) || estrutura.nos.length === 0) {
          throw new ErroPipeline(`Estrutura inesperada ou repetida no plano: ${estrutura.id}`);
        }
        vistos.add(estrutura.id);
        const geometria = await geometriaDaEstruturaFem(glb, estrutura);
        triangulosOrigem += geometria.indices.length / 3;
        geometrias.set(estrutura.id, geometria);
      }
      const arquivos = {};
      for (const nivel of NIVEIS) {
        const documento = novoDocumento();
        const buffer = documento.createBuffer();
        const cena = documento.createScene('atlas');
        for (const estrutura of sistema.estruturas) {
          const origem = geometrias.get(estrutura.id);
          const simplificada = await simplificarEstrutura(estrutura.id, origem, nivel);
          acrescentarEstrutura(documento, buffer, cena, estrutura.id, simplificada.posicoes, simplificada.indices);
          const registro = { id: estrutura.id, sistema: sistema.id, nivel: nivel.id, origem: origem.indices.length / 3, final: simplificada.indices.length / 3 };
          if (simplificada.comTeto) comTeto.push(registro);
          if (simplificada.inteira) semSimplificar.push(registro);
        }
        await documento.transform(quantize({ quantizePosition: nivel.bits, quantizationVolume: 'mesh' }), prune());
        const nome = `${corpo.prefixo}${sistema.id}-${nivel.id}.glb`;
        const { glb: dados, depois } = await fecharGlb(documento, `fem/${sistema.id}/${nivel.id}`, sistema.estruturas.length, io);
        const antes = { triangulos: triangulosOrigem };
        arquivos[nivel.id] = await gravarGlb(saida, nome, dados, sistema.estruturas.length, antes, depois, nivel, sistema.id, acumulado);
        gravados.add(nome);
      }
      sistemas.push({ id: sistema.id, nome: nomes.get(sistema.id), estruturas: sistema.estruturas.length, arquivos });
    }
  } finally {
    await glb.arquivo.close();
  }

  await limparSobras(saida, corpo, gravados);
  await fecharRelatorio(acumulado, 'relatorio-malhas-fem.json', 'feminino', {
    teto_por_estrutura: TETO_FEM,
    estruturas_com_teto: comTeto,
    estruturas_sem_simplificar: semSimplificar,
  });
  return sistemas;
}

// --------------------------------------------------------------------------- manifesto

/** Sistemas de cada corpo no manifesto que já está na saída (versão 2 = só o masculino). */
async function manifestoAnterior(saida) {
  let anterior;
  try {
    anterior = await lerJson(path.join(saida, 'manifesto.json'));
  } catch (falha) {
    if (falha?.code === 'ENOENT') return new Map();
    throw falha;
  }
  if (anterior.versao === 2 && Array.isArray(anterior.sistemas)) return new Map([['m', anterior.sistemas]]);
  if (anterior.versao === VERSAO_MANIFESTO && Array.isArray(anterior.corpos)) {
    return new Map(anterior.corpos.map((corpo) => [corpo.id, corpo.sistemas]));
  }
  throw new ErroPipeline('manifesto.json da saída em versão desconhecida: rode a conversão completa.');
}

/** Malhas que não foram convertidas agora: as do manifesto têm de estar inteiras e ser as do índice. */
async function conferirMalhas(saida, corpo, anteriores) {
  const indice = await lerJson(path.join(saida, corpo.dados.indice));
  const esperados = new Map(indice.sistemas.map((s) => [s.id, s]));
  if (!Array.isArray(anteriores) || anteriores.length !== esperados.size) {
    throw new ErroPipeline(`corpo ${corpo.id}: os sistemas do manifesto não são os do índice; converta as malhas deste corpo.`);
  }
  for (const sistema of anteriores) {
    const esperado = esperados.get(sistema.id);
    if (!esperado || esperado.estruturas !== sistema.estruturas) {
      throw new ErroPipeline(`corpo ${corpo.id}: ${sistema.id} mudou de estruturas; converta as malhas deste corpo.`);
    }
    sistema.nome = esperado.nome;
    for (const nivel of NIVEIS) {
      const malha = sistema.arquivos?.[nivel.id];
      if (!malha || malha.arquivo !== `${corpo.prefixo}${sistema.id}-${nivel.id}.glb`) {
        throw new ErroPipeline(`corpo ${corpo.id}: ${sistema.id}/${nivel.id} ausente no manifesto.`);
      }
      const atual = await descreverArquivo(saida, malha.arquivo);
      if (atual.sha !== malha.sha || atual.bytes !== malha.bytes) {
        throw new ErroPipeline(`${malha.arquivo} não confere com o manifesto; converta as malhas deste corpo.`);
      }
    }
  }
  return anteriores;
}

/** Sistemas ligados ao abrir, como o `preparar.py` deixou no plano do corpo. */
async function lerPadrao(corpo, sistemas) {
  const { padrao } = await lerJson(path.join(CACHE, corpo.plano));
  const conhecidos = new Set(sistemas.map((s) => s.id));
  if (!Array.isArray(padrao) || padrao.length === 0 || padrao.some((id) => !conhecidos.has(id))) {
    throw new ErroPipeline(`${corpo.plano}: 'padrao' ausente ou com sistema desconhecido; rode o preparar.py.`);
  }
  return padrao;
}

async function gravarManifesto(saida, corpos) {
  const manifesto = { versao: VERSAO_MANIFESTO, niveis: NIVEIS.map((n) => n.id), corpos };
  const conteudo = `${JSON.stringify(manifesto)}\n`;
  await writeFile(path.join(saida, 'manifesto.json'), conteudo);
  // A geração publicada fica registrada no git: o build do front (`scripts/conferir-atlas.mjs`)
  // só aceita ativos idênticos a este registro. Geração em outra pasta é ensaio e não registra.
  if (saida === SAIDA_PADRAO) await writeFile(MANIFESTO_ESPERADO, conteudo);
}

async function executar(saida, converter, soDados) {
  await mkdir(saida, { recursive: true });
  const anterior = await manifestoAnterior(saida);
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
  const corpos = [];
  for (const corpo of CORPOS) {
    let sistemas;
    if (!soDados && converter.includes(corpo.id)) {
      sistemas = corpo.id === 'm' ? await converterMasculino(saida, corpo, io) : await converterFeminino(saida, corpo, io);
    } else {
      sistemas = await conferirMalhas(saida, corpo, anterior.get(corpo.id));
      console.log(`corpo ${corpo.id}: ${sistemas.length} sistemas com as malhas conferidas`);
    }
    corpos.push({ id: corpo.id, ...(await descreverDados(saida, corpo)), padrao: await lerPadrao(corpo, sistemas), sistemas });
  }
  await gravarManifesto(saida, corpos);
  console.log(`manifesto gravado: ${corpos.map((c) => `${c.id}=${c.sistemas.length} sistemas`).join(', ')}`);
}

function lerArgumentos(argumentos) {
  let saida = SAIDA_PADRAO;
  let soDados = false;
  let converter = CORPOS.map((corpo) => corpo.id);
  for (let i = 0; i < argumentos.length; i += 1) {
    if (argumentos[i] === '--saida' && argumentos[i + 1]) {
      saida = path.resolve(argumentos[i + 1]);
      i += 1;
    } else if (argumentos[i] === '--corpo' && converter.includes(argumentos[i + 1])) {
      converter = [argumentos[i + 1]];
      i += 1;
    } else if (argumentos[i] === '--so-dados') {
      soDados = true;
    } else {
      throw new ErroPipeline(`Argumento desconhecido: ${argumentos[i]}`);
    }
  }
  return { saida, soDados, converter };
}

try {
  const { saida, soDados, converter } = lerArgumentos(process.argv.slice(2));
  await executar(saida, converter, soDados);
} catch (erro) {
  console.error(`ERRO: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
}
