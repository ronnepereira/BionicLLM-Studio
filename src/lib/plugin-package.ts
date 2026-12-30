/**
 * Plugins no formato dos marketplaces Git (marketplace.json + plugin.json).
 *
 * Tudo aqui é puro (sem rede e sem Tauri) para poder ser testado. O conteúdo
 * veio de terceiros, então cada campo é estreitado antes de ser usado, e o que
 * o app ainda não consegue executar é dito em palavras em vez de ser ignorado.
 */
import { isRecord } from '../types/json-guards'

export interface GithubSource { owner: string; repo: string; ref: string; /** '' = raiz do repositório */ path: string }
export interface MarketplaceOrigin { owner: string; repo: string; ref: string }

export interface PluginListing {
  name: string
  description: string
  author: string
  category: string
  homepage: string
  version: string
  /** null quando o app ainda não sabe baixar essa origem; o motivo está em `unsupported`. */
  source: GithubSource | null
  unsupported: string
  /** Pastas de skills listadas no marketplace (relativas à raiz do plugin). */
  skillDirs: string[]
}
export interface Marketplace { name: string; description: string; plugins: PluginListing[] }

const NAME = /^[A-Za-z0-9][\w.@-]{0,79}$/
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '')

/** Junta e normaliza um caminho relativo; devolve null se tentar sair da raiz. */
export function cleanPath(...parts: string[]): string | null {
  const out: string[] = []
  for (const segment of parts.join('/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..' || /[\\?#%]/.test(segment) || /[\u0000-\u001f]/.test(segment)) return null
    out.push(segment)
  }
  return out.join('/')
}

/** `owner/repo` de um endereço github.com (https ou ssh); null para qualquer outra origem. */
export function githubFromUrl(url: string): { owner: string; repo: string } | null {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9][\w.-]{0,99})\/([A-Za-z0-9][\w.-]{0,99}?)(?:\.git)?\/?$/.exec(url.trim())
  return match ? { owner: match[1], repo: match[2] } : null
}

/** "owner/repo" ou um endereço do GitHub digitado pelo usuário. */
export function parseRepoInput(input: string): { owner: string; repo: string } | null {
  const value = input.trim()
  const short = /^([A-Za-z0-9][\w.-]{0,99})\/([A-Za-z0-9][\w.-]{0,99})$/.exec(value)
  return short ? { owner: short[1], repo: short[2].replace(/\.git$/, '') } : githubFromUrl(value)
}

function resolveSource(raw: unknown, origin: MarketplaceOrigin): { source: GithubSource | null; unsupported: string } {
  if (typeof raw === 'string') {
    const path = cleanPath(raw)
    return path === null ? { source: null, unsupported: 'Caminho inválido no marketplace.' } : { source: { ...origin, path }, unsupported: '' }
  }
  if (!isRecord(raw)) return { source: null, unsupported: 'Origem do plugin não informada.' }
  const kind = text(raw.source, 20)
  const ref = text(raw.sha, 60) || text(raw.ref, 100) || 'HEAD'
  if (kind === 'github') {
    const repo = parseRepoInput(text(raw.repo, 200))
    const path = cleanPath(text(raw.path, 300))
    if (repo && path !== null) return { source: { ...repo, ref, path }, unsupported: '' }
  }
  if (kind === 'url' || kind === 'git-subdir') {
    const repo = githubFromUrl(text(raw.url, 300))
    const path = kind === 'git-subdir' ? cleanPath(text(raw.path, 300)) : ''
    if (repo && path !== null) return { source: { ...repo, ref, path }, unsupported: '' }
    if (!repo) return { source: null, unsupported: 'Hospedado fora do GitHub: o app ainda só baixa de github.com.' }
  }
  return { source: null, unsupported: 'Tipo de origem ainda não suportado.' }
}

export function parseMarketplace(raw: unknown, origin: MarketplaceOrigin): Marketplace {
  if (!isRecord(raw) || !Array.isArray(raw.plugins)) throw new Error('marketplace.json inválido: falta a lista de plugins.')
  const plugins: PluginListing[] = []
  const seen = new Set<string>()
  for (const item of raw.plugins.slice(0, 2000)) {
    if (!isRecord(item) || typeof item.name !== 'string' || !NAME.test(item.name) || seen.has(item.name)) continue
    seen.add(item.name)
    const { source, unsupported } = resolveSource(item.source, origin)
    const author = isRecord(item.author) ? text(item.author.name, 80) : text(item.author, 80)
    const skillDirs = (Array.isArray(item.skills) ? item.skills : []).flatMap(value => {
      const path = typeof value === 'string' ? cleanPath(value) : null
      return path ? [path] : []
    }).slice(0, 200)
    plugins.push({
      name: item.name,
      description: text(item.description, 600),
      author,
      category: text(item.category, 40),
      homepage: /^https:\/\//.test(text(item.homepage, 300)) ? text(item.homepage, 300) : '',
      version: text(item.version, 40),
      source, unsupported, skillDirs,
    })
  }
  const meta = isRecord(raw.metadata) ? raw.metadata : {}
  return { name: text(raw.name, 80), description: text(raw.description, 300) || text(meta.description, 300), plugins }
}

export interface TreeEntry { path: string; type: string; size?: number }
export const SUPPORT_FILE_LIMIT = 12
export const SUPPORT_FILE_CHARS = 60_000
export const SUPPORT_TOTAL_CHARS = 200_000
const SUPPORT_EXT = /\.(md|markdown|txt|json|ya?ml|csv|tsv|xml|html?|css|py|js|mjs|ts|sh|ps1|sql|toml|ini)$/i

export interface SupportFile { path: string; size: number }
export interface PluginPlan {
  skills: { name: string; path: string; files: SupportFile[] }[]
  commands: { name: string; path: string }[]
  agents: { name: string; path: string }[]
  hasHooks: boolean
  mcpPath: string | null
  manifestPath: string | null
}

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** O que o plugin contém, lido da lista de arquivos do repositório. */
export function planFromTree(tree: TreeEntry[], base: string, skillDirs: string[] = []): PluginPlan {
  const under = (rel: string) => (base ? `${base}/${rel}` : rel)
  const files = new Set(tree.filter(entry => entry.type === 'blob').map(entry => entry.path))
  const skills: PluginPlan['skills'] = []
  const addSkill = (dir: string) => {
    const path = `${dir}/SKILL.md`
    if (!files.has(path) || skills.some(skill => skill.path === path)) return
    // Arquivos de apoio: só texto, só dentro da pasta da skill, com limites de tamanho e quantidade.
    const support: SupportFile[] = []
    let total = 0
    for (const entry of tree.filter(item => item.type === 'blob' && item.path.startsWith(`${dir}/`)).sort((a, b) => a.path.localeCompare(b.path))) {
      const inside = entry.path.slice(dir.length + 1)
      const size = entry.size ?? 0
      if (inside === 'SKILL.md' || !SUPPORT_EXT.test(inside) || inside.split('/').some(part => part.startsWith('.'))) continue
      if (size <= 0 || size > SUPPORT_FILE_CHARS || total + size > SUPPORT_TOTAL_CHARS || support.length >= SUPPORT_FILE_LIMIT) continue
      support.push({ path: entry.path, size }); total += size
    }
    skills.push({ name: basename(dir), path, files: support })
  }
  for (const dir of skillDirs) addSkill(under(dir))
  for (const path of [...files].sort()) {
    const match = new RegExp(`^${under('skills').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([^/]+)/SKILL\\.md$`).exec(path)
    if (match) addSkill(`${under('skills')}/${match[1]}`)
  }
  const entries = (folder: string) => [...files].filter(path => path.startsWith(`${under(folder)}/`) && /\.md$/.test(path) && !path.slice(under(folder).length + 1).includes('/'))
    .sort().map(path => ({ name: basename(path).replace(/\.md$/, ''), path }))
  return {
    skills,
    commands: entries('commands'),
    agents: entries('agents'),
    hasHooks: [...files].some(path => path.startsWith(`${under('hooks')}/`)),
    mcpPath: files.has(under('.mcp.json')) ? under('.mcp.json') : null,
    manifestPath: files.has(under('.claude-plugin/plugin.json')) ? under('.claude-plugin/plugin.json') : null,
  }
}

export interface PluginMcpServer {
  name: string
  command: 'npx' | 'uvx' | null
  /** Servidor remoto (HTTP): endereço e cabeçalhos; `command` fica nulo. */
  url?: string
  headers?: Record<string, string>
  args: string[]
  /** Variáveis que o usuário precisa preencher (o plugin traz só o `${NOME}`). */
  envInputs: string[]
  env: Record<string, string>
  /** Vazio quando o app consegue iniciar; senão, o motivo em palavras. */
  unsupported: string
}

const REMOTE_BLOCKED_HEADERS = new Set(['host', 'content-length', 'content-type', 'accept', 'mcp-session-id', 'transfer-encoding', 'connection', 'cookie', 'set-cookie', 'upgrade', 'te', 'expect'])

/** https em qualquer lugar; http só no próprio computador; sem login no endereço e sem `${}`. */
export function isRemoteUrl(raw: string): boolean {
  if (!raw || raw.length > 2000 || /[\u0000-\u0020]|\$\{/.test(raw)) return false
  let url: URL
  try { url = new URL(raw) } catch { return false }
  if (url.username || url.password || url.hash) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
}

/** Troca `${VAR}` pelo valor informado pelo usuário. */
export function fillHeaders(headers: Record<string, string>, values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([key, val]) => [key, val.replace(/\$\{([A-Za-z_][A-Za-z0-9_]{0,79})\}/g, (_all, name: string) => values[name] ?? '')]))
}

/** Servidores do `.mcp.json` (ou do plugin.json) e o que o app consegue iniciar. */
export function parseMcpServers(raw: unknown): PluginMcpServer[] {
  const root = isRecord(raw) ? raw : {}
  const map = isRecord(root.mcpServers) ? root.mcpServers : root
  const servers: PluginMcpServer[] = []
  for (const [name, value] of Object.entries(map).slice(0, 50)) {
    if (!NAME.test(name) || !isRecord(value)) continue
    const base = { name, command: null, args: [], envInputs: [], env: {} } as const
    if (typeof value.url === 'string' || value.type === 'http' || value.type === 'sse') {
      const url = text(value.url, 2000)
      if (value.type === 'sse') {
        servers.push({ ...base, args: [], envInputs: [], env: {}, unsupported: 'Servidor remoto no formato SSE antigo: o app só fala o protocolo HTTP atual.' })
      } else if (!isRemoteUrl(url)) {
        servers.push({ ...base, args: [], envInputs: [], env: {}, unsupported: 'Endereço remoto inválido: o app aceita só https:// (ou http no próprio computador), sem variáveis.' })
      } else {
        const headers: Record<string, string> = {}
        const envInputs: string[] = []
        for (const [key, val] of Object.entries(isRecord(value.headers) ? value.headers : {}).slice(0, 20)) {
          if (!/^[A-Za-z0-9-]{1,64}$/.test(key) || REMOTE_BLOCKED_HEADERS.has(key.toLowerCase()) || typeof val !== 'string' || val.length > 4000 || /[\u0000-\u001f]/.test(val)) continue
          headers[key] = val
          for (const match of val.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]{0,79})\}/g)) if (!envInputs.includes(match[1])) envInputs.push(match[1])
        }
        servers.push({ ...base, args: [], env: {}, url, headers, envInputs, unsupported: '' })
      }
      continue
    }
    const command = text(value.command, 80)
    const args = (Array.isArray(value.args) ? value.args : []).filter((arg): arg is string => typeof arg === 'string').slice(0, 40)
    if (command !== 'npx' && command !== 'uvx') {
      servers.push({ ...base, args: [], envInputs: [], env: {}, unsupported: `Usa o programa "${command || '?'}". O app só inicia npx e uvx.` })
      continue
    }
    if (args.some(arg => /\$\{CLAUDE_PLUGIN_ROOT\}|\$\{CLAUDE_PLUGIN_DATA\}/.test(arg) || /[\u0000-\u001f]/.test(arg))) {
      servers.push({ ...base, args: [], envInputs: [], env: {}, unsupported: 'Precisa de arquivos do plugin em disco, que esta versão ainda não copia.' })
      continue
    }
    const env: Record<string, string> = {}
    const envInputs: string[] = []
    for (const [key, val] of Object.entries(isRecord(value.env) ? value.env : {}).slice(0, 30)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(key) || typeof val !== 'string') continue
      if (val.includes('${') || val === '') envInputs.push(key)
      else env[key] = val
    }
    servers.push({ name, command, args, envInputs, env, unsupported: args.some(arg => arg.includes('${')) ? 'Usa variáveis que o app não preenche.' : '' })
  }
  return servers
}

/** Resumo do `description:` do front matter de um SKILL.md. */
export function skillDescription(markdown: string): string {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)
  const value = front ? /^description:\s*(.+)$/m.exec(front[1])?.[1] ?? '' : ''
  return value.replace(/^["'>|-]\s*|["']$/g, '').trim().slice(0, 600)
}

export function pluginServerId(plugin: string, server: string): string {
  return `plugin-${plugin}-${server}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80)
}
export const pluginKey = (marketplaceId: string, name: string) => `${marketplaceId}:${name}`

// ---- Comandos "/" e agentes do plugin --------------------------------------

/** Front matter simples (`chave: valor`, uma linha por chave) e o corpo do arquivo. */
export function splitFrontMatter(markdown: string): { data: Record<string, string>; body: string } {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(markdown)
  if (!match) return { data: {}, body: markdown.trim() }
  const data: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (pair) data[pair[1].toLowerCase()] = pair[2].replace(/^(["'])([\s\S]*)\1$/, '$2').trim()
  }
  return { data, body: match[2].trim() }
}

export interface PluginCommand { name: string; summary: string; argHint: string; body: string }
export const COMMAND_BODY_LIMIT = 16_000

/** Nome de comando aceito pelo chat: letras minúsculas, números, `-` e `_`, começando por letra. */
export function commandSlug(name: string): string | null {
  const slug = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').replace(/-+$/, '').slice(0, 40)
  return slug || null
}

/**
 * Um arquivo de commands/*.md. Devolve o comando, ou o motivo de não ser usado.
 * Linhas que pedem para executar comandos antes do prompt (`!`) não são
 * suportadas: o app não roda nada por conta própria ao expandir um comando.
 */
export function parseCommandMarkdown(fileName: string, markdown: string): { command: PluginCommand } | { skipped: string } {
  const name = commandSlug(fileName)
  if (!name) return { skipped: 'nome inválido' }
  const { data, body } = splitFrontMatter(markdown)
  if (!body) return { skipped: 'vazio' }
  if (body.length > COMMAND_BODY_LIMIT) return { skipped: 'grande demais' }
  if (/(^|\s)!`/.test(body)) return { skipped: 'executa comandos do sistema antes do prompt' }
  return { command: { name, summary: (data.description || body.split(/\r?\n/)[0]).slice(0, 160), argHint: (data['argument-hint'] ?? '').slice(0, 80), body } }
}

/** Substitui `$ARGUMENTS` e `$1`..`$9`; sem marcador, os argumentos vão no fim. */
export function expandCommandBody(body: string, args: string): string {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const hasMarker = /\$ARGUMENTS|\$[1-9]\b/.test(body)
  const text = body.replace(/\$ARGUMENTS/g, args.trim()).replace(/\$([1-9])\b/g, (_all, n: string) => words[Number(n) - 1] ?? '')
  return !hasMarker && args.trim() ? `${text}\n\nArguments: ${args.trim()}` : text
}

export interface PluginAgent { name: string; instructions: string }

/** Um arquivo de agents/*.md: o corpo vira as instruções; modelo e ferramentas do plugin são ignorados. */
export function parseAgentMarkdown(fileName: string, markdown: string): { agent: PluginAgent } | { skipped: string } {
  const { data, body } = splitFrontMatter(markdown)
  const name = (data.name || fileName).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80)
  if (!name) return { skipped: 'sem nome' }
  if (!body) return { skipped: 'vazio' }
  if (body.length > 16_000) return { skipped: 'instruções grandes demais' }
  return { agent: { name, instructions: body } }
}
