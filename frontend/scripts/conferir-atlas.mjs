#!/usr/bin/env node
/**
 * Conferência dos ativos do atlas de anatomia antes do build (ADR-0029, ADR-0031).
 *
 * Os ativos (`public/atlas/`) são gerados fora do git por `ferramentas/atlas` e entram na imagem
 * junto com o código. Sem esta conferência, uma imagem construída sem eles, ou com uma geração
 * antiga, subiria normalmente e a rota do atlas só falharia no navegador do associado.
 *
 * O que vale é `atlas-esperado.json`, versionado: cópia do manifesto da geração que o commit
 * espera. O build só segue se o manifesto em `public/atlas/` for idêntico a ele, se cada arquivo
 * citado existir com o tamanho e o sha256 declarados, e se não houver arquivo sobrando na pasta.
 *
 * Uso: node scripts/conferir-atlas.mjs        (sai com 1 e diz o que fazer quando não confere)
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ESPERADO = path.join(RAIZ, 'atlas-esperado.json');
const PASTA = path.join(RAIZ, 'public', 'atlas');
const NOME = /^[a-z][a-z0-9-]{0,40}\.(json|glb)$/;
const SHA = /^[0-9a-f]{16}$/;
const CORPOS = ['m', 'f'];
const COMO_GERAR =
  'Gere os ativos dos dois corpos (docs/ATLAS.md): cd ferramentas/atlas && python3 -I preparar.py && node converter.mjs';

class NaoConfere extends Error {}

async function ler(caminho, oQue) {
  try {
    return await readFile(caminho);
  } catch (falha) {
    if (falha && falha.code === 'ENOENT') throw new NaoConfere(`${oQue} ausente (${path.relative(RAIZ, caminho)}).`);
    throw falha;
  }
}

/** Todos os arquivos que o manifesto cita, dos dois corpos (masculino e feminino). */
function arquivosDoManifesto(manifesto) {
  const corpos = Array.isArray(manifesto.corpos) ? manifesto.corpos : [];
  if (manifesto.versao !== 3 || corpos.length !== CORPOS.length || CORPOS.some((id, i) => corpos[i]?.id !== id)) {
    throw new NaoConfere('atlas-esperado.json não tem os dois corpos do atlas: rode o pipeline de novo e versione o arquivo.');
  }
  const lista = [];
  for (const corpo of corpos) {
    lista.push(corpo.indice, corpo.termos, corpo.descricoes);
    for (const sistema of Array.isArray(corpo.sistemas) ? corpo.sistemas : []) {
      for (const malha of Object.values(sistema?.arquivos ?? {})) lista.push(malha);
    }
  }
  for (const item of lista) {
    const ok =
      item && typeof item.arquivo === 'string' && NOME.test(item.arquivo) &&
      typeof item.sha === 'string' && SHA.test(item.sha) &&
      Number.isSafeInteger(item.bytes) && item.bytes > 0;
    if (!ok) throw new NaoConfere('atlas-esperado.json fora do formato: rode o pipeline de novo e versione o arquivo.');
  }
  return lista;
}

async function conferir() {
  const esperado = await ler(ESPERADO, 'atlas-esperado.json');
  const atual = await ler(path.join(PASTA, 'manifesto.json'), 'manifesto do atlas');
  if (!esperado.equals(atual)) {
    throw new NaoConfere('os ativos em public/atlas/ não são os da geração que este commit espera (manifesto diferente).');
  }
  let manifesto;
  try {
    manifesto = JSON.parse(esperado.toString('utf8'));
  } catch {
    throw new NaoConfere('atlas-esperado.json não é JSON válido.');
  }
  const arquivos = arquivosDoManifesto(manifesto);
  if (new Set(arquivos.map((a) => a.arquivo)).size !== arquivos.length) {
    throw new NaoConfere('atlas-esperado.json cita o mesmo arquivo duas vezes: rode o pipeline de novo.');
  }
  let total = 0;
  for (const { arquivo, sha, bytes } of arquivos) {
    const dados = await ler(path.join(PASTA, arquivo), 'arquivo do atlas');
    if (dados.length !== bytes) throw new NaoConfere(`${arquivo}: ${dados.length} bytes, esperado ${bytes}.`);
    if (!createHash('sha256').update(dados).digest('hex').startsWith(sha)) throw new NaoConfere(`${arquivo}: sha256 não confere.`);
    total += bytes;
  }
  const citados = new Set(['manifesto.json', ...arquivos.map((a) => a.arquivo)]);
  const sobrando = (await readdir(PASTA)).filter((nome) => !citados.has(nome));
  if (sobrando.length > 0) throw new NaoConfere(`arquivo fora do manifesto em public/atlas/: ${sobrando.slice(0, 5).join(', ')}.`);
  return { arquivos: arquivos.length, megabytes: (total / (1024 * 1024)).toFixed(1) };
}

try {
  const { arquivos, megabytes } = await conferir();
  console.log(`atlas: ${arquivos} arquivos conferidos (${megabytes} MB) com atlas-esperado.json`);
} catch (falha) {
  if (!(falha instanceof NaoConfere)) throw falha;
  console.error(`atlas: ${falha.message}\n${COMO_GERAR}`);
  process.exitCode = 1;
}
