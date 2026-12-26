import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanStaleBundles, findKeyDir, latestForWindows, notesFromChangelog } from './release-local.mjs'

const changelog = '# Changelog\n\n## [4.0.20] - 2026-12-14\n\n- Novo item.\n\n## [4.0.19] - 2026-12-12\n\n- Antigo.\n'

test('as notas vêm só da seção da versão pedida', () => {
  assert.equal(notesFromChangelog(changelog, '4.0.20'), '- Novo item.')
  assert.equal(notesFromChangelog(changelog, '4.0.19'), '- Antigo.')
  assert.throws(() => notesFromChangelog(changelog, '9.9.9'))
})

test('o latest.json só tem o Windows e exige assinatura e URL', () => {
  const manifest = { version: '4.0.20', platforms: { 'windows-x86_64': { signature: 'sig', url: 'https://x/y.msi' } } }
  const latest = latestForWindows(manifest, 'notas', new Date('2026-12-14T00:00:00Z'))
  assert.deepEqual(Object.keys(latest.platforms), ['windows-x86_64'])
  assert.equal(latest.version, '4.0.20')
  assert.throws(() => latestForWindows({ version: '1', platforms: {} }, 'n'))
})

test('a pasta da chave precisa ter chave, pública e senha', () => {
  const has = (set) => (path) => set.some((name) => path.endsWith(name))
  assert.equal(findKeyDir(['a', 'b'], has(['b/updater.key', 'b/updater.key.pub', 'b/updater-password.txt'].map((p) => p.replace('/', require_sep())))), 'b')
  assert.equal(findKeyDir(['a'], () => false), null)
  assert.equal(findKeyDir([undefined], () => true), null)
})

function require_sep() { return process.platform === 'win32' ? '\\' : '/' }

test('MSIs de builds antigos são apagados antes de compilar', () => {
  const bundle = mkdtempSync(join(tmpdir(), 'bundle-'))
  assert.equal(cleanStaleBundles(bundle), null)
  mkdirSync(join(bundle, 'msi'))
  writeFileSync(join(bundle, 'msi', 'BionicLLM Studio_4.0.29_x64_en-US.msi'), 'x')
  writeFileSync(join(bundle, 'msi', 'BionicLLM Studio_4.0.29_x64_en-US.msi.sig'), 'x')
  assert.equal(cleanStaleBundles(bundle), join(bundle, 'msi'))
  assert.equal(existsSync(join(bundle, 'msi')), false)
})
