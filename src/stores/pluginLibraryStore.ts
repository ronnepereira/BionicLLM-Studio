import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeJSONStorage } from '../lib/storage-quota'
import { githubFile, githubJson, githubTree } from '../api/plugin-github'
import { connectExternalServer, disconnectExternalServer } from '../api/mcp/external-session'
import type { MCPServerConfig } from '../api/mcp/types'
import { McpAuthRequired, signIn, signOut } from '../api/mcp/oauth'
import { useSkillStore } from './skillStore'
import { useMCPStore } from './mcpStore'
import { useAgentProfileStore } from './agentProfileStore'
import { ACTIVE_SKILL_TEXT_LIMIT, cleanSkillFiles, parseSkillMarkdown, type SkillFile } from '../lib/skills'
import { isRecord } from '../types/json-guards'
import {
  fillHeaders, parseAgentMarkdown, parseCommandMarkdown, parseMarketplace, parseMcpServers, parseRepoInput, planFromTree, pluginKey, pluginServerId, skillDescription,
  type Marketplace, type PluginCommand, type PluginListing, type PluginMcpServer, type PluginPlan,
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
  /** Comandos "/" do plugin (o texto fica aqui; o chat os lê pelo registro de comandos). */
  commands: PluginCommand[]
  /** Perfis criados no menu Agentes. */
  agentIds: string[]
  /** O que o plugin traz e não foi usado: comandos/agentes ignorados, hooks e servidores. */
  notUsed: { commands: number; agents: number; hooks: boolean; servers: string[] }
}
export interface CatalogState { loading: boolean; error: string; marketplace: Marketplace | null; fetchedAt: number }
export interface Inspection { plan: PluginPlan; servers: PluginMcpServer[] }
export interface InstallResult { skills: number; skillsEnabled: number; skillsFailed: number; servers: number; commands: number; agents: number; message: string }

export const DEFAULT_MARKETPLACES: MarketplaceRef[] = [
  { id: 'anthropics/claude-plugins-official', owner: 'anthropics', repo: 'claude-plugins-official', ref: 'main', builtin: true },
  { id: 'anthropics/skills', owner: 'anthropics', repo: 'skills', ref: 'main', builtin: true },
]
const MARKETPLACE_FILE = '.claude-plugin/marketplace.json'
const REFRESH_AFTER = 15 * 60_000
const MAX_SKILLS = 80
const MAX_COMMANDS = 60
const MAX_AGENTS = 30

/** Baixa em lotes de 6; o que falhar vira null. */
async function downloadAll(source: Parameters<typeof githubFile>[0], items: { name: string; path: string }[]) {
  const out: ({ name: string; path: string; markdown: string } | null)[] = []
  for (let start = 0; start < items.length; start += 6) {
    out.push(...await Promise.all(items.slice(start, start + 6).map(async item => {
      try { return { ...item, markdown: await githubFile(source, item.path) } } catch { return null }
    })))
  }
  return out
}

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
      const runnable = inspection.servers.filter(server => !server.unsupported && (server.command || server.url))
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

      // Arquivos de apoio (referências, modelos, scripts em texto). Se algum falhar, a skill entra sem ele.
      const support = new Map<string, SkillFile[]>()
      let supportFailed = 0
      const supportJobs = wanted.filter(skill => files.some(file => file.path === skill.path)).flatMap(skill => skill.files.map(file => ({ skill: skill.path, file })))
      for (let start = 0; start < supportJobs.length; start += 6) {
        const batch = await Promise.all(supportJobs.slice(start, start + 6).map(async job => {
          try { return { skill: job.skill, path: job.file.path, content: await githubFile(source, job.file.path) } } catch { return null }
        }))
        for (const item of batch) {
          if (!item) { supportFailed += 1; continue }
          const dir = item.skill.slice(0, item.skill.lastIndexOf('/') + 1)
          support.set(item.skill, [...(support.get(item.skill) ?? []), { path: item.path.slice(dir.length), content: item.content }])
        }
      }

      const commandFiles = await downloadAll(source, inspection.plan.commands.slice(0, MAX_COMMANDS))
      const agentFiles = await downloadAll(source, inspection.plan.agents.slice(0, MAX_AGENTS))
      let commandsIgnored = Math.max(0, inspection.plan.commands.length - MAX_COMMANDS)
      let agentsIgnored = Math.max(0, inspection.plan.agents.length - MAX_AGENTS)
      const commands: PluginCommand[] = []
      for (const file of commandFiles) {
        const parsed = file ? parseCommandMarkdown(file.name, file.markdown) : { skipped: 'download' }
        if ('command' in parsed && !commands.some(item => item.name === parsed.command.name)) commands.push(parsed.command); else commandsIgnored += 1
      }

      const skills = useSkillStore.getState()
      const skillIds: string[] = []
      let enabled = 0
      let budget = skills.skills.filter(skill => skill.enabled).reduce((sum, skill) => sum + skill.instructions.length, 0)
      for (const file of files) {
        try {
          const parsed = parseSkillMarkdown(file.markdown, file.path.split('/').slice(-2, -1)[0] ?? file.path)
          const id = useSkillStore.getState().importLocal(`plugin:${key}/${file.path}`, parsed.name, parsed.instructions, skillDescription(file.markdown), cleanSkillFiles(support.get(file.path)))
          skillIds.push(id)
          // Como no Claude, a skill nova já vem ativa, desde que caiba no limite de texto das skills ativas.
          if (budget + parsed.instructions.length <= ACTIVE_SKILL_TEXT_LIMIT) { useSkillStore.getState().setEnabled(id, true); budget += parsed.instructions.length; enabled += 1 }
        } catch { failed += 1 }
      }

      const agentIds: string[] = []
      for (const file of agentFiles) {
        const parsed = file ? parseAgentMarkdown(file.name, file.markdown) : { skipped: 'download' }
        if ('agent' in parsed) {
          try { agentIds.push(useAgentProfileStore.getState().add(parsed.agent.name, parsed.agent.instructions, '')) } catch { agentsIgnored += 1 }
        } else agentsIgnored += 1
      }

      const serverIds: string[] = []
      let connectError = ''
      for (const server of runnable) {
        const id = pluginServerId(`${listing.name}-${marketplaceId.split('/')[0]}`, server.name)
        const headers = server.url ? fillHeaders(server.headers ?? {}, envValues[server.name] ?? {}) : {}
        const hasAuthorization = Object.keys(headers).some(key => key.toLowerCase() === 'authorization')
        const config: MCPServerConfig = server.url
          ? { id, name: `${listing.name} · ${server.name}`, command: '', args: [], url: server.url, headers, ...(hasAuthorization ? {} : { oauth: {} }), enabled: true }
          : {
            id, name: `${listing.name} · ${server.name}`, command: server.command as string,
            args: server.args, env: { ...server.env, ...(envValues[server.name] ?? {}) }, enabled: true, initializeTimeoutMs: 10 * 60 * 1000,
          }
        useMCPStore.getState().addServer(config)
        serverIds.push(id)
        try {
          try { await connectExternalServer(config) } catch (error) {
            // O servidor pede login: a pessoa acabou de clicar em Instalar, então abrimos o navegador agora.
            if (!(error instanceof McpAuthRequired) || !config.oauth) throw error
            await signIn(config, error.wwwAuthenticate)
            await connectExternalServer(config)
          }
        } catch (error) { connectError = error instanceof Error ? error.message : String(error) }
      }

      const entry: InstalledPlugin = {
        key, name: listing.name, marketplaceId, description: listing.description, author: listing.author,
        version: listing.version, homepage: listing.homepage, installedAt: Date.now(), skillIds, serverIds, commands, agentIds,
        notUsed: {
          commands: commandsIgnored, agents: agentsIgnored, hooks: inspection.plan.hasHooks,
          servers: inspection.servers.filter(server => server.unsupported).map(server => server.name),
        },
      }
      set(state => ({ installed: [...state.installed, entry] }))
      const parts = [
        ...(skillIds.length || !(commands.length || agentIds.length || serverIds.length) ? [`${skillIds.length} skill${skillIds.length === 1 ? '' : 's'}`] : []),
        ...(commands.length ? [`${commands.length} comando${commands.length === 1 ? '' : 's'} /`] : []),
        ...(agentIds.length ? [`${agentIds.length} agente${agentIds.length === 1 ? '' : 's'}`] : []),
        ...(serverIds.length ? [`${serverIds.length} servidor${serverIds.length === 1 ? '' : 'es'} MCP`] : []),
      ]
      return {
        skills: skillIds.length, skillsEnabled: enabled, skillsFailed: failed, servers: serverIds.length, commands: commands.length, agents: agentIds.length,
        message: `${listing.name} instalado: ${parts.join(', ').replace(/, ([^,]*)$/, ' e $1')}.${supportFailed ? ` ${supportFailed} arquivo${supportFailed === 1 ? '' : 's'} de apoio não ${supportFailed === 1 ? 'baixou' : 'baixaram'}.` : ''}${connectError ? ` O servidor MCP não conectou: ${connectError}` : ''}`,
      }
    },

    remove: async key => {
      const plugin = get().installed.find(item => item.key === key)
      if (!plugin) return
      // Agentes primeiro: apagar um perfil também apaga as tarefas agendadas dele, e isso pode falhar.
      // Se falhar, nada mais é removido e os agentes que sobraram ficam registrados para tentar de novo.
      const left = [...plugin.agentIds]
      for (const id of plugin.agentIds) {
        try { await useAgentProfileStore.getState().remove(id); left.splice(left.indexOf(id), 1) } catch (error) {
          set(state => ({ installed: state.installed.map(item => item.key === key ? { ...item, agentIds: left } : item) }))
          throw new Error(`Não foi possível remover um agente do plugin: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      for (const id of plugin.serverIds) {
        try { await disconnectExternalServer(id) } catch { /* já estava desconectado */ }
        await signOut(id)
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
          skillIds: strings(raw.skillIds), serverIds: strings(raw.serverIds), agentIds: strings(raw.agentIds),
          commands: (Array.isArray(raw.commands) ? raw.commands : []).flatMap(item => isRecord(item) && typeof item.name === 'string' && typeof item.body === 'string' && item.body.length <= 16_000
            ? [{ name: item.name.slice(0, 40), summary: typeof item.summary === 'string' ? item.summary.slice(0, 160) : '', argHint: typeof item.argHint === 'string' ? item.argHint.slice(0, 80) : '', body: item.body }] : []).slice(0, 60),
          notUsed: { commands: typeof notUsed.commands === 'number' ? notUsed.commands : 0, agents: typeof notUsed.agents === 'number' ? notUsed.agents : 0, hooks: notUsed.hooks === true, servers: strings(notUsed.servers) },
        })
      }
    }
    return { ...current, marketplaces: [...DEFAULT_MARKETPLACES, ...extra], installed }
  },
}))
