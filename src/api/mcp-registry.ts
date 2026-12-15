import { backendCall, isTauri } from './backend'
import { MCP_REGISTRY_BASE, parseRegistryPage, type McpRegistryPage } from '../lib/mcp-catalog'

/** Uma página do registry oficial de servidores MCP (somente leitura). */
export async function searchMcpRegistry(search: string, cursor: string | null): Promise<McpRegistryPage> {
  const term = search.trim().slice(0, 80)
  if (isTauri()) {
    const raw = await backendCall<string>('studio_mcp_registry_search', { search: term || null, cursor })
    if (typeof raw !== 'string') throw new Error('Resposta inválida do registry MCP.')
    return parseRegistryPage(JSON.parse(raw))
  }
  const url = new URL('/v0/servers', MCP_REGISTRY_BASE)
  url.searchParams.set('version', 'latest')
  url.searchParams.set('limit', '30')
  if (term) url.searchParams.set('search', term)
  if (cursor) url.searchParams.set('cursor', cursor)
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), credentials: 'omit', redirect: 'error', cache: 'no-store' })
  if (!response.ok) throw new Error(`O registry MCP respondeu ${response.status}.`)
  return parseRegistryPage(await response.json())
}
