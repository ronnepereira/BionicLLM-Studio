import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  tree: ['plugins/x/skills/a/SKILL.md', 'plugins/x/skills/b/SKILL.md', 'plugins/x/.mcp.json', 'plugins/x/commands/c.md', 'plugins/x/commands/sh.md', 'plugins/x/agents/rv.md'].map(path => ({ path, type: 'blob', size: 100 })).concat([{ path: 'plugins/x/skills/a/references/guia.md', type: 'blob', size: 40 }, { path: 'plugins/x/skills/a/scripts/run.py', type: 'blob', size: 40 }]),
  connect: vi.fn(async (..._args: unknown[]) => {}),
  disconnect: vi.fn(async (..._args: unknown[]) => {}),
  failFiles: false,
}))

vi.mock('../../api/plugin-github', () => ({
  githubTree: vi.fn(async () => h.tree),
  githubFile: vi.fn(async (_src: unknown, path: string) => { if (h.failFiles || h.files[path] === undefined) throw new Error('rede'); return h.files[path] }),
  githubJson: vi.fn(async (_src: unknown, path: string) => JSON.parse(h.files[path])),
}))
vi.mock('../scheduleStore', () => ({ changeSchedules: vi.fn(async () => {}), registerScheduledProfileRemoval: vi.fn() }))
vi.mock('../../api/mcp/external-session', () => ({ connectExternalServer: (...a: unknown[]) => h.connect(...a), disconnectExternalServer: (...a: unknown[]) => h.disconnect(...a) }))
const files = h.files
const connect = h.connect
const disconnect = h.disconnect

import { usePluginLibraryStore } from '../pluginLibraryStore'
import { useAgentProfileStore } from '../agentProfileStore'
import { parseAgentCommand } from '../../lib/agent-commands'
import { buildPluginCommands } from '../../lib/plugin-commands-sync'
import { useSkillStore } from '../skillStore'
import { useMCPStore } from '../mcpStore'
import type { PluginListing } from '../../lib/plugin-package'

const listing: PluginListing = {
  name: 'demo', description: 'Plugin de teste', author: 'Acme', category: '', homepage: '', version: '1.0.0',
  source: { owner: 'acme', repo: 'demo', ref: 'main', path: 'plugins/x' }, unsupported: '', skillDirs: [],
}
const MP = 'anthropics/claude-plugins-official'

beforeEach(() => {
  files['plugins/x/skills/a/references/guia.md'] = '# Guia de A'
  files['plugins/x/skills/a/scripts/run.py'] = 'print(1)'
  h.failFiles = false
  connect.mockClear(); disconnect.mockClear()
  files['plugins/x/skills/a/SKILL.md'] = '---\nname: skill-a\ndescription: Faz A\n---\nInstruções de A'
  files['plugins/x/skills/b/SKILL.md'] = '---\nname: skill-b\n---\nInstruções de B'
  files['plugins/x/.mcp.json'] = JSON.stringify({ mcpServers: { ctx: { command: 'npx', args: ['-y', 'pkg'], env: { KEY: '${KEY}' } }, bun: { command: 'bun', args: ['x'] } } })
  files['plugins/x/commands/c.md'] = '---\ndescription: Faz C\nargument-hint: [alvo]\n---\nFaça C em $ARGUMENTS'
  files['plugins/x/commands/sh.md'] = 'Rode !`git status` e resuma'
  files['plugins/x/agents/rv.md'] = '---\nname: Revisor\nmodel: sonnet\n---\nVocê revisa código.'
  usePluginLibraryStore.setState({ installed: [] })
  useAgentProfileStore.setState({ profiles: [] })
  useSkillStore.setState({ skills: [] })
  useMCPStore.setState({ servers: [], connectedServers: [], serverTools: {} })
})

describe('instalar e remover plugin', () => {
  it('instala as skills já ativas e o servidor MCP suportado', async () => {
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    expect(inspection.plan.skills).toHaveLength(2)
    expect(inspection.plan.commands.map(command => command.name)).toEqual(['c', 'sh'])
    expect(inspection.plan.agents.map(agent => agent.name)).toEqual(['rv'])
    const result = await store.install(MP, listing, inspection, { ctx: { KEY: 'segredo' } })
    expect(result).toMatchObject({ skills: 2, skillsEnabled: 2, servers: 1, commands: 1, agents: 1 })
    expect(result.message).toBe('demo instalado: 2 skills, 1 comando / , 1 agente e 1 servidor MCP.'.replace(' / ,', ' /,'))
    expect(useSkillStore.getState().skills.map(skill => [skill.name, skill.enabled])).toEqual([['skill-a', true], ['skill-b', true]])
    expect(useSkillStore.getState().skills[0].description).toBe('Faz A')
    const server = useMCPStore.getState().servers[0]
    expect(server).toMatchObject({ command: 'npx', args: ['-y', 'pkg'], env: { KEY: 'segredo' } })
    expect(connect).toHaveBeenCalledTimes(1)
    const entry = usePluginLibraryStore.getState().installed[0]
    expect(entry.notUsed).toEqual({ commands: 1, agents: 0, hooks: false, servers: ['bun'] })
    expect(useAgentProfileStore.getState().profiles).toMatchObject([{ name: 'Revisor', instructions: 'Você revisa código.', model: '' }])
    expect(parseAgentCommand('/c o projeto', 'chat')?.expanded).toBe('Faça C em o projeto')
    expect(parseAgentCommand('/sh', 'chat')).toBeNull()
  })

  it('remover apaga skills e servidores e não deixa rastro', async () => {
    const store = usePluginLibraryStore.getState()
    await store.install(MP, listing, await store.inspect(listing), { ctx: { KEY: 'k' } })
    await usePluginLibraryStore.getState().remove(`${MP}:demo`)
    expect(useSkillStore.getState().skills).toEqual([])
    expect(useMCPStore.getState().servers).toEqual([])
    expect(usePluginLibraryStore.getState().installed).toEqual([])
    expect(useAgentProfileStore.getState().profiles).toEqual([])
    expect(parseAgentCommand('/c x', 'chat')).toBeNull()
    expect(disconnect).toHaveBeenCalledTimes(1)
  })

  it('se um agente não puder ser removido, o plugin continua instalado para tentar de novo', async () => {
    const store = usePluginLibraryStore.getState()
    await store.install(MP, listing, await store.inspect(listing), { ctx: { KEY: 'k' } })
    const { changeSchedules } = await import('../scheduleStore')
    vi.mocked(changeSchedules).mockRejectedValueOnce(new Error('agenda bloqueada'))
    await expect(usePluginLibraryStore.getState().remove(`${MP}:demo`)).rejects.toThrow(/agenda bloqueada/)
    expect(usePluginLibraryStore.getState().installed).toHaveLength(1)
    expect(useSkillStore.getState().skills).toHaveLength(2)
    expect(useMCPStore.getState().servers).toHaveLength(1)
    await usePluginLibraryStore.getState().remove(`${MP}:demo`)
    expect(usePluginLibraryStore.getState().installed).toEqual([])
    expect(useAgentProfileStore.getState().profiles).toEqual([])
  })

  it('exige as variáveis do servidor e não instala nada se faltar', async () => {
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    await expect(store.install(MP, listing, inspection, {})).rejects.toThrow(/KEY/)
    expect(useSkillStore.getState().skills).toEqual([])
    expect(useMCPStore.getState().servers).toEqual([])
  })

  it('falha de rede no download não deixa instalação pela metade', async () => {
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    h.failFiles = true
    await expect(store.install(MP, listing, inspection, { ctx: { KEY: 'k' } })).rejects.toThrow(/baixar/)
    expect(useSkillStore.getState().skills).toEqual([])
    expect(useMCPStore.getState().servers).toEqual([])
    expect(usePluginLibraryStore.getState().installed).toEqual([])
  })

  it('não instala o mesmo plugin duas vezes', async () => {
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    await store.install(MP, listing, inspection, { ctx: { KEY: 'k' } })
    await expect(usePluginLibraryStore.getState().install(MP, listing, inspection, { ctx: { KEY: 'k' } })).rejects.toThrow(/já está instalado/)
  })

  it('só ativa skills enquanto couberem no limite de texto das skills ativas', async () => {
    files['plugins/x/skills/a/SKILL.md'] = `---\nname: grande\n---\n${'x'.repeat(31_000)}`
    files['plugins/x/skills/b/SKILL.md'] = `---\nname: outra\n---\n${'y'.repeat(5_000)}`
    const store = usePluginLibraryStore.getState()
    const result = await store.install(MP, listing, await store.inspect(listing), { ctx: { KEY: 'k' } })
    expect(result.skillsEnabled).toBe(1)
    expect(useSkillStore.getState().skills.map(skill => skill.enabled)).toEqual([true, false])
  })
})

describe('marketplaces', () => {
  it('os dois oficiais ficam sempre na lista e não podem ser removidos', () => {
    usePluginLibraryStore.getState().removeMarketplace(MP)
    expect(usePluginLibraryStore.getState().marketplaces.map(item => item.id)).toContain(MP)
  })
})

describe('nomes dos comandos dos plugins', () => {
  const plugin = (name: string, installedAt: number, names: string[]) => ({
    key: `m:${name}`, name, marketplaceId: 'm', description: '', author: '', version: '', homepage: '', installedAt,
    skillIds: [], serverIds: [], agentIds: [], notUsed: { commands: 0, agents: 0, hooks: false, servers: [] },
    commands: names.map(item => ({ name: item, summary: `resumo ${item}`, argHint: '', body: `corpo ${item}` })),
  })
  it('comando nativo nunca é trocado e o conflito vira plugin-comando', () => {
    const built = buildPluginCommands([plugin('beta', 2, ['deploy', 'rev']), plugin('alfa', 1, ['deploy', 'review'])])
    expect(built.map(command => command.name)).toEqual(['deploy', 'alfa-review', 'beta-deploy', 'rev'])
    expect(built[0].summary).toBe('resumo deploy · alfa')
    expect(built.every(command => command.scope === 'chat')).toBe(true)
  })

  it('copia os arquivos de apoio da skill e segue sem o que falhar', async () => {
    delete files['plugins/x/skills/a/scripts/run.py']
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    expect(inspection.plan.skills[0].files.map(file => file.path)).toHaveLength(2)
    const result = await store.install(MP, listing, inspection, { ctx: { KEY: 'segredo' } })
    const skill = useSkillStore.getState().skills.find(item => item.name === 'skill-a')
    expect(skill?.files).toEqual([{ path: 'references/guia.md', content: '# Guia de A' }])
    expect(useSkillStore.getState().skills.find(item => item.name === 'skill-b')?.files).toBeUndefined()
    expect(result.message).toContain('1 arquivo de apoio não baixou')
  })

  it('instala servidor remoto com o token no cabeçalho e sem comando', async () => {
    files['plugins/x/.mcp.json'] = JSON.stringify({ mcpServers: { api: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${TOKEN}' } } } })
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    await expect(store.install(MP, listing, inspection, {})).rejects.toThrow(/TOKEN/)
    const result = await store.install(MP, listing, inspection, { api: { TOKEN: 'abc' } })
    expect(result.servers).toBe(1)
    expect(useMCPStore.getState().servers[0]).toMatchObject({ command: '', args: [], url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer abc' } })
    expect(connect).toHaveBeenCalledTimes(1)
  })
})
