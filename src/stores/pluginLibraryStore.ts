import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../lib/storage-quota'
import { githubFile, githubJson, githubTree } from '../api/plugin-github'
import { connectExternalServer, disconnectExternalServer } from '../api/mcp/external-session'
import { useSkillStore } from './skillStore'
import { useMCPStore } from './mcpStore'
import { ACTIVE_SKILL_TEXT_LIMIT, parseSkillMarkdown } from '../lib/skills'
import { isRecord } from '../types/json-guards'
import {
  parseMarketplace, parseMcpServers, parseRepoInput, planFromTree, pluginKey, pluginServerId, skillDescription,
  type Marketplace, type PluginListing, type PluginMcpServer, type PluginPlan,
} from '../lib/plugin-package'

export interface MarketplaceRef { id: string; owner: string; repo: string; ref: string; builtin: boolean }
export interface InstalledPlugin {
  key: string
  name: string
  marketplaceId: string
  description: string
  author: string
  version: string
  homepage: string
  installedAt: number
  skillIds: string[]
  serverIds: string[]
  /** O que o plugin traz e esta versão ainda não usa. */
  notUsed: { commands: number; agents: number; hooks: boolean; servers: string[] }
}
export interface CatalogState { loading: boolean; error: string; marketplace: Marketplace | null; fetchedAt: number }
export interface Inspection { plan: PluginPlan; servers: PluginMcpServer[] }
export interface InstallResult { skills: number; skillsEnabled: number; skillsFailed: number; servers: number; message: string }

export const DEFAULT_MARKETPLACES: MarketplaceRef[] = [
  { id: 'anthropics/claude-plugins-official', owner: 'anthropics', repo: 'claude-plugins-official', ref: 'main', builtin: true },
  { id: 'anthropics/skills', owner: 'anthropics', repo: 'skills', ref: 'main', builtin: true },
]
const MARKETPLACE_FILE = '.claude-plugin/marketplace.json'
const REFRESH_AFTER = 15 * 60_000
const MAX_SKILLS = 80

interface State {
  marketplaces: MarketplaceRef[]
  installed: InstalledPlugin[]
  catalogs: Record<string, CatalogState>
  refresh: (id?: string, force?: boolean) => Promise<void>
  addMarketplace: (input: string) => Promise<string>
  removeMarketplace: (id: string) => void
  inspect: (listing: PluginListing) => Promise<Inspection>
  install: (marketplaceId: string, listing: PluginListing, inspection: Inspection, envValues: Record<string, Record<string, string>>) => Promise<InstallResult>
  remove: (key: string) => Promise<void>
}

const emptyCatalog = (): CatalogState => ({ loading: false, error: '', marketplace: null, fetchedAt: 0 })
const pending = new Map<string, Promise<void>>()

export const usePluginLibraryStore = create<State>()(persist((set, get) => {
  const patch = (id: string, value: Partial<CatalogState>) =>
    set(state => ({ catalogs: { ...state.catalogs, [id]: { ...(state.catalogs[id] ?? emptyCatalog()), ...value } } }))
  const originOf = (id: string) => {
    const found = get().marketplaces.find(item => item.id === id)
    if (!found) throw new Error('Marketplace não encontrado.')
    return found
  }
  return {
    marketplaces: DEFAULT_MARKETPLACES,
    installed: [],
    catalogs: {},

    refresh: async (id, force = false) => {
      const ids = id ? [id] : get().marketplaces.map(item => item.id)
      await Promise.all(ids.map(target => {
        const running = pending.get(target)
        if (running) return running
        const current = get().catalogs[target]
        if (!force && current?.marketplace && Date.now() - current.fetchedAt < REFRESH_AFTER) return Promise.resolve()
        patch(target, { loading: true, error: '' })
        const job = (async () => {
          try {
            const origin = originOf(target)
            const marketplace = parseMarketplace(await githubJson(origin, MARKETPLACE_FILE), origin)
            patch(target, { marketplace, fetchedAt: Date.now() })
          } catch (error) {
            patch(target, { error: error instanceof Error ? error.message : String(error) })
          } finally { patch(target, { loading: false }); pending.delete(target) }
        })()
        pending.set(target, job)
        return job
      }))
    },

    addMarketplace: async input => {
      const repo = parseRepoInput(input)
      if (!repo) throw new Error('Informe o repositório no formato dono/repositório ou o endereço do GitHub.')
      const id = `${repo.owner}/${repo.repo}`
      if (get().marketplaces.some(item => item.id.toLowerCase() === id.toLowerCase())) throw new Error('Esse marketplace já está na lista.')
      const entry: MarketplaceRef = { id, ...repo, ref: 'HEAD', builtin: false }
      // Só entra na lista se o arquivo existir e for um marketplace de verdade.
      parseMarketplace(await githubJson(entry, MARKETPLACE_FILE), entry)
      set(state => ({ marketplaces: [...state.marketplaces, entry] }))
      await get().refresh(id, true)
      return id
    },

    removeMarketplace: id => set(state => {
      const found = state.marketplaces.find(item => item.id === id)
      if (!found || found.builtin) return state
      const { [id]: _gone, ...catalogs } = state.catalogs
      return { marketplaces: state.marketplaces.filter(item => item.id !== id), catalogs }
    }),

    inspect: async listing => {
      if (!listing.source) throw new Error(listing.unsupported || 'Origem não suportada.')
      const source = listing.source
      const tree = await githubTree(source)
      const plan = planFromTree(tree, source.path, listing.skillDirs)
      const servers = plan.mcpPath ? parseMcpServers(await githubJson(source, plan.mcpPath)) : []
      return { plan, servers }
    },

    install: async (marketplaceId, listing, inspection, envValues) => {
      const source = listing.source
      if (!source) throw new Error(listing.unsupported || 'Origem não suportada.')
      const key = pluginKey(marketplaceId, listing.name)
      if (get().installed.some(item => item.key === key)) throw new Error('Este plugin já está instalado.')
      const runnable = inspection.servers.filter(server => !server.unsupported && server.command)
      for (const server of runnable) for (const name of server.envInputs) {
        if (!(envValues[server.name]?.[name] ?? '').trim()) throw new Error(`Falta informar ${name} (${server.name}).`)
        if (/[\u0000-\u001f]/.test(envValues[server.name][name])) throw new Error(`Valor inválido em ${name}.`)
      }
      // Tudo é baixado antes de mexer no app: uma falha de rede não deixa a instalação pela metade.
      const wanted = inspection.plan.skills.slice(0, MAX_SKILLS)
      const files: { path: string; markdown: string }[] = []
      let failed = Math.max(0, inspection.plan.skills.length - wanted.length)
      for (let start = 0; start < wanted.length; start += 6) {
        const batch = await Promise.all(wanted.slice(start, start + 6).map(async skill => {
          try { return { path: skill.path, markdown: await githubFile(source, skill.path) } } catch { return null }
        }))
        for (const item of batch) if (item) files.push(item); else failed += 1
      }
      if (wanted.length > 0 && files.length === 0) throw new Error('Não foi possível baixar as skills do plugin. Verifique a conexão e tente de novo.')

      const skills = useSkillStore.getState()
      const skillIds: string[] = []
      let enabled = 0
      let budget = skills.skills.filter(skill => skill.enabled).reduce((sum, skill) => sum + skill.instructions.length, 0)
      for (const file of files) {
        try {
          const parsed = parseSkillMarkdown(file.markdown, file.path.split('/').slice(-2, -1)[0] ?? file.path)
          const id = useSkillStore.getState().importLocal(`plugin:${key}/${file.path}`, parsed.name, parsed.instructions, skillDescription(file.markdown))
          skillIds.push(id)
          // Como no Claude, a skill nova já vem ativa, desde que caiba no limite de texto das skills ativas.
          if (budget + parsed.instructions.length <= ACTIVE_SKILL_TEXT_LIMIT) { useSkillStore.getState().setEnabled(id, true); budget += parsed.instructions.length; enabled += 1 }
        } catch { failed += 1 }
      }

      const serverIds: string[] = []
      let connectError = ''
      for (const server of runnable) {
        const id = pluginServerId(`${listing.name}-${marketplaceId.split('/')[0]}`, server.name)
        const config = {
          id, name: `${listing.name} · ${server.name}`, command: server.command as string,
          args: server.args, env: { ...server.env, ...(envValues[server.name] ?? {}) }, enabled: true, initializeTimeoutMs: 10 * 60 * 1000,
        }
        useMCPStore.getState().addServer(config)
        serverIds.push(id)
        try { await connectExternalServer(config) } catch (error) { connectError = error instanceof Error ? error.message : String(error) }
      }

      const entry: InstalledPlugin = {
        key, name: listing.name, marketplaceId, description: listing.description, author: listing.author,
        version: listing.version, homepage: listing.homepage, installedAt: Date.now(), skillIds, serverIds,
        notUsed: {
          commands: inspection.plan.commands.length, agents: inspection.plan.agents.length, hooks: inspection.plan.hasHooks,
          servers: inspection.servers.filter(server => server.unsupported).map(server => server.name),
        },
      }
      set(state => ({ installed: [...state.installed, entry] }))
      const parts = [`${skillIds.length} skill${skillIds.length === 1 ? '' : 's'}`, ...(serverIds.length ? [`${serverIds.length} servidor${serverIds.length === 1 ? '' : 'es'} MCP`] : [])]
      return {
        skills: skillIds.length, skillsEnabled: enabled, skillsFailed: failed, servers: serverIds.length,
        message: `${listing.name} instalado: ${parts.join(' e ')}.${connectError ? ` O servidor MCP não conectou: ${connectError}` : ''}`,
      }
    },

    remove: async key => {
      const plugin = get().installed.find(item => item.key === key)
      if (!plugin) return
      for (const id of plugin.serverIds) {
        try { await disconnectExternalServer(id) } catch { /* já estava desconectado */ }
        useMCPStore.getState().removeServer(id)
      }
      const skills = useSkillStore.getState()
      for (const id of plugin.skillIds) skills.remove(id)
      set(state => ({ installed: state.installed.filter(item => item.key !== key) }))
    },
  }
}, {
  name: 'bionic-plugin-library-v1',
  storage: safeJSONStorage(),
  partialize: state => ({ marketplaces: state.marketplaces.filter(item => !item.builtin), installed: state.installed }),
  merge: (saved, current) => {
    const extra: MarketplaceRef[] = []
    const installed: InstalledPlugin[] = []
    if (isRecord(saved)) {
      for (const raw of Array.isArray(saved.marketplaces) ? saved.marketplaces : []) {
        const parsed = isRecord(raw) && typeof raw.id === 'string' ? parseRepoInput(raw.id) : null
        if (parsed && !DEFAULT_MARKETPLACES.some(item => item.id === `${parsed.owner}/${parsed.repo}`)) extra.push({ id: `${parsed.owner}/${parsed.repo}`, ...parsed, ref: 'HEAD', builtin: false })
      }
      for (const raw of Array.isArray(saved.installed) ? saved.installed : []) {
        if (!isRecord(raw) || typeof raw.key !== 'string' || typeof raw.name !== 'string' || typeof raw.marketplaceId !== 'string') continue
        const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 200) : [])
        const notUsed = isRecord(raw.notUsed) ? raw.notUsed : {}
        installed.push({
          key: raw.key, name: raw.name, marketplaceId: raw.marketplaceId,
          description: typeof raw.description === 'string' ? raw.description.slice(0, 600) : '',
          author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
          version: typeof raw.version === 'string' ? raw.version.slice(0, 40) : '',
          homepage: typeof raw.homepage === 'string' && /^https:\/\//.test(raw.homepage) ? raw.homepage.slice(0, 300) : '',
          installedAt: typeof raw.installedAt === 'number' ? raw.installedAt : 0,
          skillIds: strings(raw.skillIds), serverIds: strings(raw.serverIds),
          notUsed: { commands: typeof notUsed.commands === 'number' ? notUsed.commands : 0, agents: typeof notUsed.agents === 'number' ? notUsed.agents : 0, hooks: notUsed.hooks === true, servers: strings(notUsed.servers) },
        })
      }
    }
    return { ...current, marketplaces: [...DEFAULT_MARKETPLACES, ...extra], installed }
  },
}))
