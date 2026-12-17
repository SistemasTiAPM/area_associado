#!/usr/bin/env node
/**
 * Pipeline do atlas de anatomia, etapa 2 de 2 (ADR-0028): malhas.
 *
 * Lê o plano gravado por `preparar.py` (`.cache/plano.json`) e as malhas OBJ do BodyParts3D
 * (`.cache/obj/`) e grava, para cada sistema e nível de detalhe, um GLB com um nó por
 * estrutura (nome = id FMA). Por estrutura: junta os elementos, solda vértices, simplifica e
 * quantiza as posições (KHR_mesh_quantization).
 *
 * O que NÃO sai no arquivo, de propósito: normais (o navegador recalcula), materiais e texturas
 * (a cor é do sistema, aplicada na tela) e qualquer extensão de compressão (Draco e meshopt
 * exigiriam WebAssembly ou `blob:`, que a CSP da área não aceita — ADR-0013).
 *
 * Por fim grava `manifesto.json` (arquivo, sha256, bytes, triângulos) e `relatorio-malhas.json`.
 *
 * `--so-dados` não toca as malhas: confere os GLB do manifesto que já existe (tamanho e sha256)
 * e só atualiza as entradas dos arquivos de dados (`indice.json`, `termos-pt.json`,
 * `descricoes-pt.json`). É o caminho de quando muda nome ou texto, que é o caso comum.
 *
 * Uso: node converter.mjs [--saida DIR] [--so-dados]
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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

const ID_SISTEMA = /^[a-z]{3,16}$/;
const ID_ESTRUTURA = /^FMA\d{1,7}$/;
const NOME_OBJ = /^FJ\d{1,6}M?\.obj$/;
const NOME_GLB = /^[a-z]{3,16}-[a-z]{3,12}\.glb$/;
const VERSAO_MANIFESTO = 2;
const MILIMETRO = 0.001;
const TETO_VERTICES_ESTRUTURA = 4_000_000;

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

async function converterSistema(sistema, geometrias, nivel, io) {
  const documento = new Document();
  documento.setLogger(new Logger(Logger.Verbosity.WARN));
  const buffer = documento.createBuffer();
  const cena = documento.createScene('atlas');
  for (const estrutura of sistema.estruturas) {
    const { posicoes, indices } = geometrias.get(estrutura.id);
    const primitiva = documento
      .createPrimitive()
      .setAttribute('POSITION', documento.createAccessor().setType('VEC3').setArray(posicoes.slice()).setBuffer(buffer))
      .setIndices(documento.createAccessor().setType('SCALAR').setArray(indices.slice()).setBuffer(buffer));
    const malha = documento.createMesh(estrutura.id).addPrimitive(primitiva);
    cena.addChild(documento.createNode(estrutura.id).setMesh(malha));
  }
  const antes = contar(documento);
  await documento.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: nivel.proporcao, error: nivel.erro }),
    quantize({ quantizePosition: nivel.bits, quantizationVolume: 'mesh' }),
    prune(),
  );
  const depois = contar(documento);
  if (depois.vazias.length > 0) {
    throw new ErroPipeline(`${sistema.id}/${nivel.id}: estruturas sem triângulo após simplificar: ${depois.vazias.slice(0, 5)}`);
  }
  const nos = documento.getRoot().listNodes().filter((no) => no.getMesh());
  if (nos.length !== sistema.estruturas.length) {
    throw new ErroPipeline(`${sistema.id}/${nivel.id}: ${nos.length} nós para ${sistema.estruturas.length} estruturas.`);
  }
  const extensoes = documento.getRoot().listExtensionsUsed().map((e) => e.extensionName);
  if (extensoes.some((nome) => nome !== 'KHR_mesh_quantization')) {
    throw new ErroPipeline(`${sistema.id}/${nivel.id}: extensão não permitida no GLB: ${extensoes}`);
  }
  const glb = Buffer.from(await io.writeBinary(documento));
  return { glb, antes, depois };
}

async function lerJson(caminho) {
  return JSON.parse(await readFile(caminho, 'utf8'));
}

async function descreverArquivo(pasta, nome) {
  const dados = await readFile(path.join(pasta, nome));
  return { arquivo: nome, sha: sha256(dados).slice(0, 16), bytes: dados.length };
}

/** Arquivos de dados do manifesto: mesmos três, na conversão completa e no `--so-dados`. */
async function descreverDados(saida) {
  return {
    indice: await descreverArquivo(saida, 'indice.json'),
    termos: await descreverArquivo(saida, 'termos-pt.json'),
    descricoes: await descreverArquivo(saida, 'descricoes-pt.json'),
  };
}

async function gravarManifesto(saida, sistemas) {
  const manifesto = { versao: VERSAO_MANIFESTO, niveis: NIVEIS.map((n) => n.id), ...(await descreverDados(saida)), sistemas };
  const conteudo = `${JSON.stringify(manifesto)}\n`;
  await writeFile(path.join(saida, 'manifesto.json'), conteudo);
  // A geração publicada fica registrada no git: o build do front (`scripts/conferir-atlas.mjs`)
  // só aceita ativos idênticos a este registro. Geração em outra pasta é ensaio e não registra.
  if (saida === SAIDA_PADRAO) await writeFile(MANIFESTO_ESPERADO, conteudo);
}

/** Só os dados mudaram: as malhas do manifesto atual têm de estar inteiras e ser as do plano. */
async function atualizarDados(saida) {
  const anterior = await lerJson(path.join(saida, 'manifesto.json'));
  const indice = await lerJson(path.join(saida, 'indice.json'));
  const esperados = new Map(indice.sistemas.map((s) => [s.id, s]));
  if (!Array.isArray(anterior.sistemas) || anterior.sistemas.length !== esperados.size) {
    throw new ErroPipeline('--so-dados: os sistemas do manifesto não são os do índice; rode a conversão completa.');
  }
  for (const sistema of anterior.sistemas) {
    const esperado = esperados.get(sistema.id);
    if (!esperado || esperado.estruturas !== sistema.estruturas) {
      throw new ErroPipeline(`--so-dados: ${sistema.id} mudou de estruturas; rode a conversão completa.`);
    }
    sistema.nome = esperado.nome;
    for (const nivel of NIVEIS) {
      const malha = sistema.arquivos?.[nivel.id];
      if (!malha || !NOME_GLB.test(malha.arquivo)) throw new ErroPipeline(`--so-dados: ${sistema.id}/${nivel.id} ausente no manifesto.`);
      const atual = await descreverArquivo(saida, malha.arquivo);
      if (atual.sha !== malha.sha || atual.bytes !== malha.bytes) {
        throw new ErroPipeline(`--so-dados: ${malha.arquivo} não confere com o manifesto; rode a conversão completa.`);
      }
    }
  }
  await gravarManifesto(saida, anterior.sistemas);
  console.log(`manifesto atualizado: dados novos, ${anterior.sistemas.length} sistemas com as malhas conferidas`);
}

async function executar(saida) {
  const plano = await lerJson(path.join(CACHE, 'plano.json'));
  const pastaObj = path.join(CACHE, 'obj');
  const indice = await lerJson(path.join(saida, 'indice.json'));
  const nomes = new Map(indice.sistemas.map((s) => [s.id, s.nome]));

  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
  await mkdir(saida, { recursive: true });

  const gravados = new Set();
  const sistemas = [];
  const relatorio = { niveis: NIVEIS, sistemas: {}, total: {} };
  const totais = Object.fromEntries(NIVEIS.map((n) => [n.id, { bytes: 0, gzip: 0, brotli: 0, triangulos: 0, vertices: 0 }]));
  let triangulosOrigem = 0;

  for (const sistema of plano.sistemas) {
    if (!ID_SISTEMA.test(sistema.id) || !nomes.has(sistema.id)) throw new ErroPipeline(`Sistema inesperado no plano: ${sistema.id}`);
    const geometrias = new Map();
    for (const estrutura of sistema.estruturas) {
      if (!ID_ESTRUTURA.test(estrutura.id)) throw new ErroPipeline(`Estrutura inesperada no plano: ${estrutura.id}`);
      geometrias.set(estrutura.id, await geometriaDaEstrutura(estrutura, pastaObj));
    }
    const arquivos = {};
    relatorio.sistemas[sistema.id] = {};
    for (const nivel of NIVEIS) {
      const { glb, antes, depois } = await converterSistema(sistema, geometrias, nivel, io);
      const nome = `${sistema.id}-${nivel.id}.glb`;
      await writeFile(path.join(saida, nome), glb);
      gravados.add(nome);
      const gzip = gzipSync(glb, { level: 6 }).length;
      const brotli = brotliCompressSync(glb, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } }).length;
      arquivos[nivel.id] = { arquivo: nome, sha: sha256(glb).slice(0, 16), bytes: glb.length, triangulos: depois.triangulos };
      relatorio.sistemas[sistema.id][nivel.id] = {
        estruturas: sistema.estruturas.length,
        triangulos_origem: antes.triangulos,
        triangulos: depois.triangulos,
        vertices: depois.vertices,
        bytes: glb.length,
        gzip,
        brotli,
      };
      const total = totais[nivel.id];
      total.bytes += glb.length;
      total.gzip += gzip;
      total.brotli += brotli;
      total.triangulos += depois.triangulos;
      total.vertices += depois.vertices;
      if (nivel === NIVEIS[0]) triangulosOrigem += antes.triangulos;
      console.log(
        `${nome}: ${sistema.estruturas.length} estruturas, ${antes.triangulos} -> ${depois.triangulos} triângulos, ` +
          `${(glb.length / 1048576).toFixed(2)} MB (gzip ${(gzip / 1048576).toFixed(2)} MB)`,
      );
    }
    sistemas.push({ id: sistema.id, nome: nomes.get(sistema.id), estruturas: sistema.estruturas.length, arquivos });
  }

  // GLB de execução anterior que não pertence mais ao plano sai da pasta.
  for (const nome of await readdir(saida)) {
    if (NOME_GLB.test(nome) && !gravados.has(nome)) await rm(path.join(saida, nome));
  }

  await gravarManifesto(saida, sistemas);

  relatorio.total = { triangulos_origem: triangulosOrigem, ...totais };
  await writeFile(path.join(RAIZ, 'relatorio-malhas.json'), `${JSON.stringify(relatorio, null, 2)}\n`);
  for (const nivel of NIVEIS) {
    const t = totais[nivel.id];
    console.log(
      `TOTAL ${nivel.id}: ${t.triangulos} triângulos, ${(t.bytes / 1048576).toFixed(1)} MB ` +
        `(gzip ${(t.gzip / 1048576).toFixed(1)} MB, brotli ${(t.brotli / 1048576).toFixed(1)} MB)`,
    );
  }
}

function lerArgumentos(argumentos) {
  let saida = SAIDA_PADRAO;
  let soDados = false;
  for (let i = 0; i < argumentos.length; i += 1) {
    if (argumentos[i] === '--saida' && argumentos[i + 1]) {
      saida = path.resolve(argumentos[i + 1]);
      i += 1;
    } else if (argumentos[i] === '--so-dados') {
      soDados = true;
    } else {
      throw new ErroPipeline(`Argumento desconhecido: ${argumentos[i]}`);
    }
  }
  return { saida, soDados };
}

try {
  const { saida, soDados } = lerArgumentos(process.argv.slice(2));
  await (soDados ? atualizarDados(saida) : executar(saida));
} catch (erro) {
  console.error(`ERRO: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exitCode = 1;
}
