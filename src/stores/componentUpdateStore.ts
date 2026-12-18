import { create } from 'zustand'
import { backendCall, isTauri } from '../api/backend'
import { MCPExternalClient } from '../api/mcp/external-client'
import { connectExternalServer, disconnectExternalServer } from '../api/mcp/external-session'
import type { MCPServerConfig } from '../api/mcp/types'
import { reaStatus, reaServerConfig } from '../lib/plugins/rea'
import { startRea, stopRea, useReaRuntime } from '../lib/plugins/rea-runtime'
import { useBackgroundJobStore } from './backgroundJobStore'
import { useCreateStore } from './createStore'
import { useGenerationStore } from './generationStore'
import { useMCPStore } from './mcpStore'
import { useSettingsStore } from './settingsStore'
import { useUpdateStore } from './updateStore'
import { useVoiceSessionStore } from './voiceSessionStore'

export interface EngineVersion { tag: string; commit: string; backend: string; directory: string }
export interface EngineStatus {
  active: EngineVersion | null
  rollback?: Pick<EngineVersion, 'tag' | 'backend'> | null
  bundledTag: string
  bundledCommit: string
}
interface PackageOption { backend: string; label: string; bytes: number }
export interface PackageCatalog { tag: string; options: PackageOption[] }
interface PluginTarget { id: string; name: string; package: string; sourceKind: 'npm' | 'pypi' }
interface PluginStatus { target: PluginTarget; installed: string | null; latest: string; available: boolean }
interface Manifest { version: string; tarball: string; source: string; nodeRange: string; bin?: string }
type Activity = { name: string; phase: 'download' | 'validate' | 'activate' }

export const useComponentUpdateStore = create<{
  engine: EngineStatus | null
  catalog: PackageCatalog | null
  candidate: EngineVersion | null
  manualEnginePending: boolean
  plugins: Record<string, PluginStatus>
  activity: Activity | null
  progress: number | null
  appInstallAt?: number
  error: string
}>()(() => ({ engine: null, catalog: null, candidate: null, manualEnginePending: false, plugins: {}, activity: null, progress: null, error: '' }))

const state = useComponentUpdateStore.getState
const set = useComponentUpdateStore.setState
export const REA_TARGET: PluginTarget = { id: 'rea', name: 'REA', package: 'rea-agents', sourceKind: 'npm' }

export function updateWorkIsIdle() {
  return !Object.keys(useGenerationStore.getState().runs).length
    && !Object.values(useBackgroundJobStore.getState().jobs).some(job => job.state === 'running')
    && !useCreateStore.getState().isGenerating
    && ['idle', 'error'].includes(useVoiceSessionStore.getState().phase)
}

export function pluginTarget(server: ReturnType<typeof useMCPStore.getState>['servers'][number]): PluginTarget | undefined {
  if (!/^(?:npx(?:\.cmd)?|uvx(?:\.exe)?)$/i.test(server.command)) return
  const sourceKind = server.sourceKind || (/^uvx/i.test(server.command) ? 'pypi' : 'npm')
  const spec = server.args.find(a => a.startsWith('--package='))?.slice(10)
    ?? (server.args.includes('--from') ? server.args[server.args.indexOf('--from') + 1] : server.args.find(a => !a.startsWith('-')))
  const match = sourceKind === 'pypi' ? spec?.match(/^([\w.-]+)(?:==([^/]+))?$/) : spec?.match(/^(@[\w.-]+\/[\w.-]+|[\w.-]+)(?:@([^/]+))?$/)
  const pkg = server.sourcePackage || match?.[1]
  if (pkg) return { id: server.id, name: server.name, package: pkg, sourceKind }
}

/**
 * Arguments that start a verified, downloaded package.
 * npm: `npx --yes --package=<file.tgz> -- <command> ...`. The bare .tgz path
 * must never be the command: Windows then asks which app opens a .tgz (4.0.27).
 * PyPI: `uvx --from <file> ...`.
 */
export function pluginLaunchArgs(args: string[], sourceKind: string, pkg: string, tarball: string, bin?: string): string[] {
  if (sourceKind === 'pypi') {
    const at = args.indexOf('--from')
    return at >= 0 ? args.map((a, i) => i === at + 1 ? tarball : a) : ['--from', tarball, ...args]
  }
  const dashDash = args.indexOf('--')
  if (args.some(a => a.startsWith('--package=')) && dashDash >= 0) {
    return args.map(a => a.startsWith('--package=') ? `--package=${tarball}` : a)
  }
  // Original form: `-y <package>[@version] <arguments the server needs>`.
  const index = args.findIndex(a => !a.startsWith('-'))
  const rest = index >= 0 ? args.slice(index + 1) : []
  const command = bin || pkg.split('/').pop() || pkg
  return ['--yes', `--package=${tarball}`, '--', command, ...rest]
}

function newer(latest: string, installed: string) {
  // Only promote versions whose numeric release can be ordered reliably.
  const parse = (version: string) => /^v?(\d+(?:\.\d+)*)(?:\+[\w.-]+)?$/.exec(version)?.[1].split('.').map(Number)
  const a = parse(latest)
  const b = parse(installed)
  if (!a || !b) return false
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff) return diff > 0
  }
  return false
}

export function availableEngine(engine: EngineStatus | null, catalog: PackageCatalog | null) {
  const installed = engine?.active?.tag ?? engine?.bundledTag
  if (!installed || !catalog || !newer(catalog.tag.slice(1), installed.slice(1))) return null
  return catalog
}

export async function refreshEngineStatus() {
  const engine = await backendCall<EngineStatus>('engine_source_status')
  set({ engine })
  return engine
}

export async function checkEngine() {
  const [catalog] = await Promise.all([
    backendCall<PackageCatalog>('engine_package_catalog', { tag: null }),
    refreshEngineStatus(),
  ])
  set({ catalog })
  return catalog
}

function setPlugin(status: PluginStatus) {
  set(s => ({ plugins: { ...s.plugins, [status.target.id]: status } }))
}

export async function checkPlugin(target: PluginTarget) {
  const { id, package: pkg, sourceKind } = target
  const [manifest, installed] = await Promise.all([
    backendCall<Manifest>('plugin_source_stage', { id, package: pkg, sourceKind, checkOnly: true }),
    id === 'rea' ? reaStatus().then(s => s.version) : backendCall<string | null>('plugin_source_installed', { id, package: pkg, sourceKind }),
  ])
  const status = { target, installed, latest: manifest.version, available: !!installed && newer(manifest.version, installed) }
  setPlugin(status)
  return status
}

function requireIdle() {
  if (!updateWorkIsIdle()) throw new Error('Aguarde as tarefas ativas terminarem para instalar a atualização.')
}

async function runActivity(name: string, phase: Activity['phase'], run: () => Promise<void>) {
  if (state().activity || useUpdateStore.getState().downloadStatus === 'installing') return false
  set({ activity: { name, phase }, error: '', progress: null })
  try { await run(); return true }
  catch (error) { set({ error: String(error) }); return false }
  finally { set({ activity: null, progress: null }) }
}

async function listenDownload(event: string) {
  try {
    const { listen } = await import('@tauri-apps/api/event')
    return await listen<[number, number | null]>(event, ({ payload: [loaded, total] }) => {
      if (total) set({ progress: Math.min(100, Math.floor(100 * loaded / total)) })
    })
  } catch { /* Show the indeterminate indicator when native progress is unavailable. */ }
}

function stageEngine(tag: string, backend: string) {
  return runActivity('BU Engine', 'download', async () => {
    set({ candidate: null })
    const unlisten = await listenDownload('bionic-engine-download')
    try {
      const candidate = await backendCall<EngineVersion>('engine_package_download', { tag, backend })
      set({ candidate })
    } finally { unlisten?.() }
  })
}

function activateEngine(rollback = false) {
  return runActivity('BU Engine', 'activate', async () => {
    requireIdle()
    const replacedTag = state().engine?.active?.tag
    await backendCall('engine_source_activate', { rollback })
    if (rollback && replacedTag) useSettingsStore.getState().updateSettings({ engineSkippedUpdateTag: replacedTag })
    set({ candidate: null })
    await refreshEngineStatus()
  })
}

export function rollbackEngine() {
  if (state().manualEnginePending) return
  void activateEngine(true)
}

async function finishManualEngineUpdate() {
  if (!state().manualEnginePending || state().activity || !updateWorkIsIdle()
    || useUpdateStore.getState().downloadStatus === 'installing') return
  set({ manualEnginePending: false })
  await activateEngine()
}

export async function installEngineUpdate(tag: string, backend: string) {
  if (state().manualEnginePending || state().activity) return
  const candidate = state().candidate
  const alreadyStaged = candidate?.tag === tag && candidate.backend === backend
  if (!alreadyStaged && !(await stageEngine(tag, backend))) return
  set({ manualEnginePending: true, error: '' })
  await finishManualEngineUpdate()
}

export function updatePlugin(status: PluginStatus, automatic = false) {
  const { id, name, package: pkg, sourceKind } = status.target
  return runActivity(name, 'download', async () => {
    let activated = false
    let stoppedRea = false
    let stoppedExternal: MCPServerConfig | undefined
    let candidate: MCPExternalClient | undefined
    const server = useMCPStore.getState().servers.find(s => s.id === id)
    const allowed = () => {
      requireIdle()
      if (automatic && !pluginAutoEnabled(id)) throw new Error('A instalação automática do plugin foi desativada.')
      if (id !== 'rea') {
        const latest = useMCPStore.getState().servers.find(s => s.id === id)
        const current = latest && pluginTarget(latest)
        if (!current || latest !== server || current.package !== pkg || current.sourceKind !== sourceKind) throw new Error('A configuração do plugin mudou.')
      }
    }
    const unlisten = await listenDownload('bionic-plugin-download')
    try {
      allowed()
      const manifest = await backendCall<Manifest>('plugin_source_stage', { id, package: pkg, sourceKind, expectedVersion: status.latest })
      allowed()
      set({ activity: { name, phase: 'validate' } })
      if (id === 'rea') {
        const old = await reaStatus()
        candidate = new MCPExternalClient({ ...reaServerConfig({ ...old, ready: true, nodeOk: !!old.node, version: manifest.version, tarball: manifest.tarball, nodeRange: manifest.nodeRange }), id: 'rea-update-check' })
        if (!(await candidate.connect()).length) throw new Error('O plugin não forneceu ferramentas MCP.')
        await candidate.disconnect(); candidate = undefined
        allowed()
        if (useSettingsStore.getState().settings.reaPluginEnabled) { await stopRea(); stoppedRea = true }
        allowed()
        set({ activity: { name, phase: 'activate' } })
        await backendCall('plugin_source_activate', { id, rollback: false }); activated = true
        if (stoppedRea && useSettingsStore.getState().settings.reaPluginEnabled) {
          await startRea()
          if (useReaRuntime.getState().phase !== 'on') throw new Error(useReaRuntime.getState().error || 'Falha ao iniciar o REA.')
        }
      } else if (server) {
        const args = pluginLaunchArgs(server.args, sourceKind, pkg, manifest.tarball, manifest.bin)
        const config = { ...server, sourcePackage: pkg, sourceKind, args, env: { ...server.env, npm_config_engine_strict: 'true', npm_config_ignore_scripts: 'true' } }
        candidate = new MCPExternalClient({ ...config, id: `${id}-update-check` })
        await candidate.connect()
        await candidate.disconnect(); candidate = undefined
        allowed()
        if (useMCPStore.getState().connectedServers.includes(id)) {
          await disconnectExternalServer(id)
          stoppedExternal = server
        }
        allowed()
        set({ activity: { name, phase: 'activate' } })
        await backendCall('plugin_source_activate', { id, rollback: false }); activated = true
        if (stoppedExternal) await connectExternalServer(config)
        useMCPStore.getState().updateServer(id, { args, sourcePackage: pkg, sourceKind, env: config.env })
      }
      setPlugin({ ...status, installed: manifest.version, available: false })
    } catch (error) {
      await candidate?.disconnect().catch(() => {})
      if (activated) await backendCall('plugin_source_activate', { id, rollback: true }).catch(() => {})
      if (stoppedRea && useSettingsStore.getState().settings.reaPluginEnabled) await startRea()
      if (stoppedExternal) await connectExternalServer(stoppedExternal).catch(() => {})
      throw error
    } finally { unlisten?.() }
  })
}

function pluginAutoEnabled(id: string) {
  const settings = useSettingsStore.getState().settings
  return id === 'rea' ? settings.pluginAutoUpdate === true : settings.managedPluginsAutoUpdate === true
}

let nextCheck = 0
let working = false
const attempted = new Set<string>()

function allowAutoAppInstall(version: string) {
  const app = useUpdateStore.getState()
  return useSettingsStore.getState().settings.appAutoInstall === true
    && app.updateAvailable && app.latestVersion === version && app.dismissed !== version
    && app.downloadStatus === 'downloaded' && !app.isChecking && updateWorkIsIdle() && !state().activity
}

export async function pollComponentUpdates() {
  if (!isTauri() || working || !useSettingsStore.persist.hasHydrated() || !useMCPStore.persist.hasHydrated()) return
  working = true
  try {
    if (Date.now() >= nextCheck) {
      nextCheck = Date.now() + 6 * 60 * 60 * 1000
      const targets = useMCPStore.getState().servers.map(pluginTarget).filter(target => target !== undefined)
      const checks: Promise<unknown>[] = [...targets, REA_TARGET].map(checkPlugin)
      if (/Windows/i.test(navigator.userAgent)) checks.push(checkEngine())
      await Promise.allSettled(checks)
    }
    const app = useUpdateStore.getState()
    const settings = useSettingsStore.getState().settings
    const appReady = settings.appAutoInstall && app.updateAvailable && app.dismissed !== app.latestVersion ? app.latestVersion : null
    if (!appReady || app.downloadStatus !== 'downloaded' || !updateWorkIsIdle() || state().activity) {
      if (state().appInstallAt) set({ appInstallAt: undefined })
    }
    if (!updateWorkIsIdle() || state().activity || app.downloadStatus === 'installing') return
    if (state().manualEnginePending) {
      await finishManualEngineUpdate()
      return
    }
    if (appReady) {
      if (app.downloadStatus === 'idle') { void app.downloadUpdate(); return }
      if (app.downloadStatus === 'downloaded') {
        const deadline = state().appInstallAt
        if (!deadline) set({ appInstallAt: Date.now() + 30_000 })
        else if (Date.now() >= deadline && allowAutoAppInstall(appReady)) {
          await app.installAndRestart(() => allowAutoAppInstall(appReady))
        }
        return
      }
    }
    const { engine, catalog, candidate, plugins } = state()
    const available = availableEngine(engine, catalog)
    const backend = engine?.active?.backend ?? 'vulkan'
    const chosen = available?.options.find(option => option.backend === backend)
    if (settings.engineAutoUpdate && available && chosen && available.tag !== settings.engineSkippedUpdateTag) {
      const key = `engine:${available.tag}:${backend}`
      if (!attempted.has(key) && (!candidate || (candidate.tag === available.tag && candidate.backend === backend))) {
        if (!candidate && !(await stageEngine(available.tag, backend))) { attempted.add(key); return }
        if (updateWorkIsIdle() && useSettingsStore.getState().settings.engineAutoUpdate) {
          attempted.add(key)
          await activateEngine()
        }
        return
      }
    }
    for (const plugin of Object.values(plugins)) {
      const { id } = plugin.target
      const key = `plugin:${id}:${plugin.target.package}:${plugin.latest}`
      if (!plugin.available || !pluginAutoEnabled(id) || attempted.has(key)) continue
      attempted.add(key)
      await updatePlugin(plugin, true)
      return
    }
  } finally { working = false }
}
