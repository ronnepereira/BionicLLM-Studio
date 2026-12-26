#!/usr/bin/env node
// Publica uma versão do BionicLLM Studio a partir do PC do dono:
// compila o MSI, assina com a chave do atualizador que está no disco,
// confere a assinatura, monta o latest.json e cria o release no GitHub com `gh`.
//
// Uso:
//   node scripts/release-local.mjs                 compila, assina e publica como PRÉ-LANÇAMENTO
//   node scripts/release-local.mjs --promote v4.0.20   promove a "latest" (dispara a atualização automática)
//   node scripts/release-local.mjs --dry-run       compila, assina e confere, sem publicar
//
// A chave privada nunca é lida por este script nem impressa: só o CAMINHO dela vai
// para o ambiente do processo de build (TAURI_SIGNING_PRIVATE_KEY_PATH) e a senha
// também só por ambiente. Nada disso entra em argumentos de linha de comando.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = 'x86_64-pc-windows-msvc'
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

/** Notas de uma versão, tiradas da seção "## [x.y.z]" do CHANGELOG. */
export function notesFromChangelog(changelog, version) {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`))
  if (start < 0) throw new Error(`CHANGELOG.md não tem a seção da versão ${version}.`)
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## ['))
  const text = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim()
  if (!text) throw new Error(`A seção ${version} do CHANGELOG.md está vazia.`)
  return text
}

/** latest.json só com o Windows, que é a única plataforma construída neste fluxo. */
export function latestForWindows(manifest, notes, now = new Date()) {
  const entry = manifest.platforms?.['windows-x86_64']
  if (!entry?.signature || !entry?.url) throw new Error('O recibo do build não tem o alvo windows-x86_64.')
  return { version: manifest.version, notes, pub_date: now.toISOString(), platforms: { 'windows-x86_64': entry } }
}

/** Primeira pasta com updater.key, updater.key.pub e updater-password.txt. */
export function findKeyDir(candidates, exists = existsSync) {
  for (const dir of candidates.filter(Boolean)) {
    if (['updater.key', 'updater.key.pub', 'updater-password.txt'].every((name) => exists(join(dir, name)))) return dir
  }
  return null
}

/**
 * Apaga o que sobrou de builds anteriores em bundle/msi. O `collect` exige
 * exatamente um instalador; um MSI antigo ali dentro faz o release falhar
 * depois de o build inteiro já ter terminado ("Expected exactly one updater payload").
 * Devolve a pasta limpa, ou null se ela não existia.
 */
export function cleanStaleBundles(bundleDir) {
  const msiDir = join(bundleDir, 'msi')
  if (!existsSync(msiDir)) return null
  rmSync(msiDir, { recursive: true, force: true })
  return msiDir
}

function keyCandidates() {
  const found = [process.env.BIONIC_SIGNING_DIR]
  for (const parent of [join(homedir(), 'Documents', 'BionicLLM-chaves'), join(homedir(), '.codex', 'signing')]) {
    if (!existsSync(parent)) continue
    found.push(parent)
    for (const entry of readdirSync(parent, { withFileTypes: true })) if (entry.isDirectory()) found.push(join(parent, entry.name))
  }
  return found
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' && /\.(cmd|bat)$|^(npm|npx)$/.test(command), ...options })
  if (result.status !== 0) throw new Error(`Falhou: ${command} ${args.slice(0, 3).join(' ')}`)
}

function out(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' && command === 'npm' })
  if (result.status !== 0) throw new Error(`Falhou: ${command} ${args.join(' ')}`)
  return result.stdout.trim()
}

function promote(tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error('Informe a tag, por exemplo: --promote v4.0.20')
  run('gh', ['release', 'edit', tag, '--prerelease=false', '--latest'])
  console.log(`${tag} agora é a versão "latest": os apps instalados vão receber o aviso de atualização.`)
}

function publish(dryRun) {
  const pkg = readJson(join(ROOT, 'package.json'))
  const conf = readJson(join(ROOT, 'src-tauri/tauri.conf.json'))
  const version = pkg.version
  const tag = `v${version}`
  const publication = readJson(join(ROOT, 'bionic-publication.json'))

  run('node', ['scripts/bionic-publication.mjs', 'validate', tag], { env: { ...process.env, GITHUB_REPOSITORY: publication.repository } })
  if (out('git', ['status', '--porcelain'])) throw new Error('Há alterações não commitadas. Faça `git reset --hard origin/main` (ou commite) antes de publicar.')
  run('git', ['fetch', '-q', 'origin'])
  const head = out('git', ['rev-parse', 'HEAD'])
  if (head !== out('git', ['rev-parse', 'origin/main'])) throw new Error('A pasta não está igual ao origin/main. Rode `git fetch origin && git reset --hard origin/main`.')
  if (!existsSync(join(ROOT, 'src-tauri', 'bin')) || !readdirSync(join(ROOT, 'src-tauri', 'bin')).some((name) => /^lu-llama-server/.test(name))) {
    throw new Error('Falta src-tauri\\bin (lu-llama-server e as DLLs). Copie da pasta antiga antes de compilar.')
  }
  const existing = spawnSync('gh', ['release', 'view', tag, '--repo', publication.repository], { cwd: ROOT, stdio: 'ignore', shell: process.platform === 'win32' })
  if (existing.status === 0) throw new Error(`Já existe um release ${tag}. Nada foi alterado; suba a versão em package.json antes.`)

  const keyDir = findKeyDir(keyCandidates())
  if (!keyDir) throw new Error('Chave do atualizador não encontrada. Defina BIONIC_SIGNING_DIR com a pasta que tem updater.key, updater.key.pub e updater-password.txt.')
  if (readFileSync(join(keyDir, 'updater.key.pub'), 'utf8').trim() !== conf.plugins.updater.pubkey) throw new Error('A chave encontrada não é a do app instalado (pubkey diferente). Nada foi compilado.')

  const buildEnv = {
    ...process.env,
    TAURI_SIGNING_PRIVATE_KEY_PATH: join(keyDir, 'updater.key'),
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(join(keyDir, 'updater.key'), 'utf8'),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: readFileSync(join(keyDir, 'updater-password.txt'), 'utf8').trim(),
  }
  const cleaned = cleanStaleBundles(join(ROOT, 'src-tauri', 'target', TARGET, 'release', 'bundle'))
  if (cleaned) console.log('Instaladores de builds anteriores removidos de bundle\\msi.')
  run('npm', ['run', 'tauri', '--', 'build', '--ci', '--target', TARGET, '--bundles', 'msi', '--config', 'src-tauri/tauri.bionic-release.conf.json'], { env: buildEnv })

  const work = mkdtempSync(join(tmpdir(), 'bionic-release-'))
  const assets = join(work, 'assets')
  run('node', ['scripts/bionic-release-assets.mjs', 'collect', 'windows', join('src-tauri', 'target', TARGET, 'release', 'bundle'), assets, tag])

  const notes = notesFromChangelog(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), version)
  const latest = latestForWindows(readJson(join(assets, 'manifest-windows.json')), `${notes}\n\nWindows: instalador MSI, sem certificado comercial (o Windows pode avisar na primeira instalação).`)
  writeFileSync(join(assets, 'latest.json'), JSON.stringify(latest, null, 2) + '\n')
  const files = readdirSync(assets).filter((name) => !name.startsWith('manifest-'))
  writeFileSync(join(assets, 'SHA256SUMS.txt'), files.map((name) => `${createHash('sha256').update(readFileSync(join(assets, name))).digest('hex')}  ${name}`).join('\n') + '\n')
  const notesFile = join(work, 'notes.md')
  writeFileSync(notesFile, `${notes}\n\nSó Windows (MSI). Publicado como pré-lançamento: não atualiza os apps instalados até ser promovido a "latest".\n`)

  if (dryRun) {
    console.log(`Teste concluído: MSI compilado, assinado e conferido em ${assets}. Nada foi publicado.`)
    return
  }
  const upload = [...files, 'SHA256SUMS.txt'].filter((name, i, all) => all.indexOf(name) === i).map((name) => join(assets, name))
  run('gh', ['release', 'create', tag, ...upload, '--repo', publication.repository, '--target', head, '--title', `BionicLLM Studio ${version}`, '--notes-file', notesFile, '--prerelease'])
  const url = out('gh', ['release', 'view', tag, '--repo', publication.repository, '--json', 'url', '--jq', '.url'])
  console.log(`\nPronto: ${url}\nPré-lançamento criado (não atualiza apps instalados). Para liberar a atualização automática: node scripts/release-local.mjs --promote ${tag}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2)
    if (args[0] === '--promote') promote(args[1])
    else publish(args.includes('--dry-run'))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}

