/**
 * Catálogo de servidores MCP: lê o registry oficial e monta o plano de instalação.
 *
 * Tudo aqui é puro (sem rede, sem Tauri) para poder ser testado. O que vem do
 * registry foi escrito por TERCEIROS, então cada campo é estreitado antes de
 * virar comando, e só o que o app consegue executar com segurança é aceito:
 * pacotes npm (via npx) e PyPI (via uvx), que são os dois lançadores permitidos
 * em src-tauri/capabilities/default.json. Docker, NuGet e servidores remotos
 * (HTTP) ficam de fora com o motivo dito em palavras.
 */
import { asRecordArray, asString, isRecord } from '../types/json-guards'

export const MCP_REGISTRY_BASE = 'https://registry.modelcontextprotocol.io'

export interface McpEnvSpec { name: string; description: string; required: boolean; secret: boolean; defaultValue: string }
export interface McpArgSpec { name: string; description: string; required: boolean }
export interface McpPackage {
  kind: 'npm' | 'pypi' | 'other'
  identifier: string
  version: string
  /** O que o registry diz sobre o transporte; vazio quando não diz nada. */
  transport: string
  env: McpEnvSpec[]
  /** Argumentos posicionais que o usuário precisa informar (ex.: a pasta do servidor de arquivos). */
  positional: McpArgSpec[]
}
export interface McpCatalogEntry {
  /** Nome técnico, também a chave de "já instalado". */
  name: string
  title: string
  description: string
  version: string
  repository: string
  packages: McpPackage[]
  remotes: number
  origin: 'curated' | 'registry'
  /** Passos que o app não consegue fazer sozinho (ex.: o addon dentro do Blender). */
  afterInstall?: string
}

const strings = (v: unknown, key: string): string => asString(isRecord(v) ? v[key] : undefined) ?? ''

function parsePackage(raw: Record<string, unknown>): McpPackage {
  const registry = strings(raw, 'registryType').toLowerCase() || strings(raw, 'registry_type').toLowerCase()
  const kind: McpPackage['kind'] = registry === 'npm' ? 'npm' : registry === 'pypi' ? 'pypi' : 'other'
  const transport = isRecord(raw.transport) ? strings(raw.transport, 'type') : strings(raw, 'transport')
  const env = asRecordArray(raw.environmentVariables).map((item) => ({
    name: strings(item, 'name'),
    description: strings(item, 'description'),
    required: item.isRequired === true,
    secret: item.isSecret === true,
    defaultValue: strings(item, 'default'),
  })).filter((item) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(item.name))
  const positional = asRecordArray(raw.packageArguments)
    .filter((item) => strings(item, 'type') === 'positional')
    .map((item) => ({ name: strings(item, 'valueHint') || strings(item, 'name') || 'value', description: strings(item, 'description'), required: item.isRequired === true }))
  return { kind, identifier: strings(raw, 'identifier'), version: strings(raw, 'version'), transport, env, positional }
}

/** Uma entrada da resposta de `GET /v0/servers`, ou null quando não é um servidor. */
export function parseRegistryServer(raw: unknown): McpCatalogEntry | null {
  const server = isRecord(raw) && isRecord(raw.server) ? raw.server : raw
  if (!isRecord(server)) return null
  const name = strings(server, 'name')
  if (!/^[A-Za-z0-9._/-]{1,200}$/.test(name)) return null
  const repository = isRecord(server.repository) ? strings(server.repository, 'url') : ''
  return {
    name,
    title: strings(server, 'title') || name.split('/').pop() || name,
    description: strings(server, 'description').slice(0, 500),
    version: strings(server, 'version'),
    repository: /^https:\/\//.test(repository) ? repository : '',
    packages: asRecordArray(server.packages).map(parsePackage),
    remotes: asRecordArray(server.remotes).length,
    origin: 'registry',
  }
}

export interface McpRegistryPage { entries: McpCatalogEntry[]; nextCursor: string | null }

export function parseRegistryPage(raw: unknown): McpRegistryPage {
  if (!isRecord(raw)) return { entries: [], nextCursor: null }
  const seen = new Set<string>()
  const entries: McpCatalogEntry[] = []
  for (const item of Array.isArray(raw.servers) ? raw.servers : []) {
    const entry = parseRegistryServer(item)
    if (entry && !seen.has(entry.name)) { seen.add(entry.name); entries.push(entry) }
  }
  const cursor = isRecord(raw.metadata) ? strings(raw.metadata, 'nextCursor') || strings(raw.metadata, 'next_cursor') : ''
  return { entries, nextCursor: /^[A-Za-z0-9._~+/=-]{1,300}$/.test(cursor) ? cursor : null }
}

const NPM_ID = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const PYPI_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const VERSION = /^[0-9A-Za-z.+_-]{1,40}$/

export interface McpUserInput { env: Record<string, string>; positional: string[] }
export type McpInstallPlan =
  | { ok: true; pkg: McpPackage; command: 'npx' | 'uvx'; prerequisite: 'Node.js' | 'uv'; baseArgs: string[] }
  | { ok: false; reason: string }

/** Escolhe o primeiro pacote que o app sabe rodar, ou diz por que nenhum serve. */
export function planInstall(entry: McpCatalogEntry): McpInstallPlan {
  for (const pkg of entry.packages) {
    if (pkg.transport && pkg.transport !== 'stdio') continue
    const pinned = VERSION.test(pkg.version) && pkg.version !== 'latest'
    if (pkg.kind === 'npm' && NPM_ID.test(pkg.identifier)) {
      return { ok: true, pkg, command: 'npx', prerequisite: 'Node.js', baseArgs: ['-y', pinned ? `${pkg.identifier}@${pkg.version}` : pkg.identifier] }
    }
    if (pkg.kind === 'pypi' && PYPI_ID.test(pkg.identifier)) {
      return { ok: true, pkg, command: 'uvx', prerequisite: 'uv', baseArgs: [pinned ? `${pkg.identifier}@${pkg.version}` : pkg.identifier] }
    }
  }
  if (entry.packages.length === 0 && entry.remotes > 0) return { ok: false, reason: 'Este servidor é remoto (HTTP), e o BionicLLM Studio ainda só roda servidores locais.' }
  if (entry.packages.length === 0) return { ok: false, reason: 'O registry não traz um pacote instalável para este servidor.' }
  return { ok: false, reason: 'Este servidor usa um formato que o app ainda não instala sozinho (por exemplo Docker ou NuGet). Veja o projeto para instalar à mão.' }
}

/** Identificador estável do servidor instalado a partir de uma entrada do catálogo. */
export function catalogServerId(name: string): string {
  return `catalog-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)}`
}

/** Valida o que o usuário digitou e devolve o comando final, ou o motivo da recusa. */
export function buildServerConfig(
  entry: McpCatalogEntry,
  plan: Extract<McpInstallPlan, { ok: true }>,
  input: McpUserInput,
): { ok: true; id: string; name: string; command: 'npx' | 'uvx'; args: string[]; env: Record<string, string> } | { ok: false; reason: string } {
  const args = [...plan.baseArgs]
  for (const [index, spec] of plan.pkg.positional.entries()) {
    const value = (input.positional[index] ?? '').trim()
    if (!value) {
      if (spec.required) return { ok: false, reason: `Falta informar: ${spec.name}.` }
      continue
    }
    // Um valor que começa com "-" viraria uma opção do pacote, não um dado.
    if (value.startsWith('-') || /[\u0000-\u001f]/.test(value)) return { ok: false, reason: `Valor inválido em ${spec.name}.` }
    args.push(value)
  }
  const env: Record<string, string> = {}
  for (const spec of plan.pkg.env) {
    const value = (input.env[spec.name] ?? spec.defaultValue).trim()
    if (!value) {
      if (spec.required) return { ok: false, reason: `Falta informar a variável ${spec.name}.` }
      continue
    }
    if (/[\u0000-\u001f]/.test(value)) return { ok: false, reason: `Valor inválido em ${spec.name}.` }
    env[spec.name] = value
  }
  return { ok: true, id: catalogServerId(entry.name), name: entry.title, command: plan.command, args, env }
}

/** O comando exatamente como será executado, para o usuário conferir antes de instalar. */
export function commandLine(command: string, args: string[]): string {
  return [command, ...args.map((arg) => (/^[A-Za-z0-9@._:/\\=+-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`))].join(' ')
}

const pkg = (kind: 'npm' | 'pypi', identifier: string, positional: McpArgSpec[] = []): McpPackage =>
  ({ kind, identifier, version: '', transport: 'stdio', env: [], positional })

/**
 * Lista curada: servidores de referência do projeto MCP e o do Blender.
 * Sem versão fixa de propósito — o usuário recebe a atual; o comando exato
 * aparece antes de instalar.
 */
export const CURATED_MCP: McpCatalogEntry[] = [
  {
    name: 'curated/blender', title: 'Blender', origin: 'curated', version: '', remotes: 0,
    description: 'Controla o Blender: cena, objetos, materiais e código Python, com o addon MCP for Blender.',
    repository: 'https://github.com/ahujasid/mcp-for-blender',
    packages: [pkg('pypi', 'mcp-for-blender')],
    afterInstall: 'Falta o addon dentro do Blender: rode `uvx mcp-for-blender install-addon`, abra o Blender, ative "Interface: MCP for Blender" em Edit → Preferences → Add-ons e, no painel lateral (tecla N), clique em Start MCP Server.',
  },
  {
    name: 'curated/filesystem', title: 'Arquivos (pasta permitida)', origin: 'curated', version: '', remotes: 0,
    description: 'Lê e escreve arquivos só dentro da pasta que você informar.',
    repository: 'https://github.com/modelcontextprotocol/servers',
    packages: [pkg('npm', '@modelcontextprotocol/server-filesystem', [{ name: 'pasta permitida', description: 'Caminho da pasta que o servidor pode acessar', required: true }])],
  },
  {
    name: 'curated/memory', title: 'Memória (grafo de conhecimento)', origin: 'curated', version: '', remotes: 0,
    description: 'Memória persistente em grafo para o modelo guardar e consultar fatos.',
    repository: 'https://github.com/modelcontextprotocol/servers',
    packages: [pkg('npm', '@modelcontextprotocol/server-memory')],
  },
  {
    name: 'curated/sequential-thinking', title: 'Raciocínio em etapas', origin: 'curated', version: '', remotes: 0,
    description: 'Ajuda o modelo a quebrar problemas em etapas e revisar o caminho.',
    repository: 'https://github.com/modelcontextprotocol/servers',
    packages: [pkg('npm', '@modelcontextprotocol/server-sequential-thinking')],
  },
  {
    name: 'curated/fetch', title: 'Buscar páginas web', origin: 'curated', version: '', remotes: 0,
    description: 'Baixa uma página e entrega o conteúdo em texto para o modelo.',
    repository: 'https://github.com/modelcontextprotocol/servers',
    packages: [pkg('pypi', 'mcp-server-fetch')],
  },
  {
    name: 'curated/time', title: 'Data, hora e fuso', origin: 'curated', version: '', remotes: 0,
    description: 'Dá ao modelo a hora certa e converte entre fusos horários.',
    repository: 'https://github.com/modelcontextprotocol/servers',
    packages: [pkg('pypi', 'mcp-server-time')],
  },
]
