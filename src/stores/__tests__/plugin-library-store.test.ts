import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  tree: ['plugins/x/skills/a/SKILL.md', 'plugins/x/skills/b/SKILL.md', 'plugins/x/.mcp.json', 'plugins/x/commands/c.md'].map(path => ({ path, type: 'blob' })),
  connect: vi.fn(async (..._args: unknown[]) => {}),
  disconnect: vi.fn(async (..._args: unknown[]) => {}),
  failFiles: false,
}))

vi.mock('../../api/plugin-github', () => ({
  githubTree: vi.fn(async () => h.tree),
  githubFile: vi.fn(async (_src: unknown, path: string) => { if (h.failFiles) throw new Error('rede'); return h.files[path] }),
  githubJson: vi.fn(async (_src: unknown, path: string) => JSON.parse(h.files[path])),
}))
vi.mock('../../api/mcp/external-session', () => ({ connectExternalServer: (...a: unknown[]) => h.connect(...a), disconnectExternalServer: (...a: unknown[]) => h.disconnect(...a) }))
const files = h.files
const connect = h.connect
const disconnect = h.disconnect

import { usePluginLibraryStore } from '../pluginLibraryStore'
import { useSkillStore } from '../skillStore'
import { useMCPStore } from '../mcpStore'
import type { PluginListing } from '../../lib/plugin-package'

const listing: PluginListing = {
  name: 'demo', description: 'Plugin de teste', author: 'Acme', category: '', homepage: '', version: '1.0.0',
  source: { owner: 'acme', repo: 'demo', ref: 'main', path: 'plugins/x' }, unsupported: '', skillDirs: [],
}
const MP = 'anthropics/claude-plugins-official'

beforeEach(() => {
  h.failFiles = false
  connect.mockClear(); disconnect.mockClear()
  files['plugins/x/skills/a/SKILL.md'] = '---\nname: skill-a\ndescription: Faz A\n---\nInstruções de A'
  files['plugins/x/skills/b/SKILL.md'] = '---\nname: skill-b\n---\nInstruções de B'
  files['plugins/x/.mcp.json'] = JSON.stringify({ mcpServers: { ctx: { command: 'npx', args: ['-y', 'pkg'], env: { KEY: '${KEY}' } }, bun: { command: 'bun', args: ['x'] } } })
  usePluginLibraryStore.setState({ installed: [] })
  useSkillStore.setState({ skills: [] })
  useMCPStore.setState({ servers: [], connectedServers: [], serverTools: {} })
})

describe('instalar e remover plugin', () => {
  it('instala as skills já ativas e o servidor MCP suportado', async () => {
    const store = usePluginLibraryStore.getState()
    const inspection = await store.inspect(listing)
    expect(inspection.plan.skills).toHaveLength(2)
    expect(inspection.plan.commands).toEqual(['c'])
    const result = await store.install(MP, listing, inspection, { ctx: { KEY: 'segredo' } })
    expect(result).toMatchObject({ skills: 2, skillsEnabled: 2, servers: 1 })
    expect(useSkillStore.getState().skills.map(skill => [skill.name, skill.enabled])).toEqual([['skill-a', true], ['skill-b', true]])
    expect(useSkillStore.getState().skills[0].description).toBe('Faz A')
    const server = useMCPStore.getState().servers[0]
    expect(server).toMatchObject({ command: 'npx', args: ['-y', 'pkg'], env: { KEY: 'segredo' } })
    expect(connect).toHaveBeenCalledTimes(1)
    const entry = usePluginLibraryStore.getState().installed[0]
    expect(entry.notUsed).toEqual({ commands: 1, agents: 0, hooks: false, servers: ['bun'] })
  })

  it('remover apaga skills e servidores e não deixa rastro', async () => {
    const store = usePluginLibraryStore.getState()
    await store.install(MP, listing, await store.inspect(listing), { ctx: { KEY: 'k' } })
    await usePluginLibraryStore.getState().remove(`${MP}:demo`)
    expect(useSkillStore.getState().skills).toEqual([])
    expect(useMCPStore.getState().servers).toEqual([])
    expect(usePluginLibraryStore.getState().installed).toEqual([])
    expect(disconnect).toHaveBeenCalledTimes(1)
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
