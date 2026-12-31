/**
 * Cliente MCP para servidores remotos (transporte HTTP "Streamable").
 *
 * Cada mensagem JSON-RPC sai como um POST feito pelo Rust (`studio_mcp_http_request`);
 * a resposta vem como JSON ou como fluxo SSE com a mensagem esperada. Esta classe tem a
 * mesma interface pública do cliente de processo local (connect, callTool, disconnect).
 */
import type { MCPToolDefinition, MCPServerConfig, ToolArgs } from './types'
import { backendCall, isTauri } from '../backend'
import { APP_VERSION } from '../../lib/app-version'
import { log } from '../../lib/logger'
import { isRecord } from '../../types/json-guards'
import { McpAuthRequired, getAccessToken } from './oauth'
import { REQUEST_TIMEOUT_MS, formatToolResult, parseJsonRpcResponse, toolsFromResult } from './external-client'

interface HttpReply { status: number; session_id: string | null; content_type: string; www_authenticate: string | null; body: string }

/** A mensagem JSON-RPC com este `id`, vinda como JSON puro (um objeto ou lote) ou como eventos SSE. */
export function pickRpcMessage(contentType: string, body: string, id: number): unknown {
  const texts: string[] = []
  if (/text\/event-stream/i.test(contentType)) {
    for (const block of body.replace(/\r\n?/g, '\n').split('\n\n')) {
      const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
      if (data.trim()) texts.push(data)
    }
  } else if (body.trim()) texts.push(body)
  for (const text of texts) {
    let parsed: unknown
    try { parsed = JSON.parse(text) } catch { continue }
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (isRecord(item) && item.id === id) return item
    }
  }
  return null
}

const hasStaticAuth = (config: MCPServerConfig) => Object.keys(config.headers ?? {}).some(key => key.toLowerCase() === 'authorization')

export class MCPHttpClient {
  private requestId = 0
  private sessionId: string | null = null
  private protocolVersion: string | null = null
  private connected = false
  private readonly config: MCPServerConfig

  constructor(config: MCPServerConfig) { this.config = config }

  /** Cabeçalhos fixos do servidor + o token do login OAuth (se o servidor usa OAuth). */
  private async headerList(forceRefresh = false): Promise<[string, string][]> {
    const headers = Object.entries(this.config.headers ?? {})
    if (this.config.oauth && !hasStaticAuth(this.config)) {
      const token = await getAccessToken(this.config.id, forceRefresh)
      if (!token) throw new McpAuthRequired()
      headers.push(['Authorization', `Bearer ${token}`])
    }
    if (this.protocolVersion) headers.push(['MCP-Protocol-Version', this.protocolVersion])
    return headers
  }

  private async post(body: string, timeoutMs: number, retried = false): Promise<HttpReply> {
    if (!isTauri()) throw new Error('Servidores remotos só funcionam no aplicativo instalado.')
    const reply = await backendCall<HttpReply>('studio_mcp_http_request', {
      method: 'POST', url: this.config.url, headers: await this.headerList(retried), sessionId: this.sessionId, body, timeoutSecs: Math.ceil(timeoutMs / 1000),
    })
    if (!isRecord(reply) || typeof reply.status !== 'number') throw new Error('Resposta inválida do servidor.')
    // Token vencido ou revogado: uma renovação e uma nova tentativa antes de pedir login.
    if (reply.status === 401 && this.config.oauth && !hasStaticAuth(this.config) && !retried) return this.post(body, timeoutMs, true)
    if (reply.session_id) this.sessionId = reply.session_id
    return reply
  }

  private fail(reply: HttpReply): Error {
    if (reply.status === 401 && !hasStaticAuth(this.config)) return new McpAuthRequired(reply.www_authenticate)
    if (reply.status === 401 || reply.status === 403) return new Error('O servidor recusou o acesso. Confira o token informado.')
    if (reply.status === 404 && this.sessionId) return new Error('A sessão com o servidor expirou. Desconecte e conecte de novo.')
    return new Error(`O servidor respondeu ${reply.status}.`)
  }

  private async request(method: string, params?: unknown, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<unknown> {
    const id = ++this.requestId
    const reply = await this.post(JSON.stringify({ jsonrpc: '2.0', id, method, params }), timeoutMs > 0 ? timeoutMs : REQUEST_TIMEOUT_MS)
    if (reply.status < 200 || reply.status >= 300) throw this.fail(reply)
    const message = parseJsonRpcResponse(pickRpcMessage(reply.content_type, reply.body, id))
    if (!message) throw new Error(`O servidor não respondeu a ${method}.`)
    if (message.error) throw new Error(message.error.message)
    return message.result
  }

  async connect(): Promise<MCPToolDefinition[]> {
    try {
      const init = await this.request('initialize', {
        protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bionicllm-studio', version: APP_VERSION },
      }, this.config.initializeTimeoutMs)
      const negotiated = isRecord(init) && typeof init.protocolVersion === 'string' ? init.protocolVersion : ''
      if (/^\d{4}-\d{2}-\d{2}$/.test(negotiated)) this.protocolVersion = negotiated
      const note = await this.post(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), REQUEST_TIMEOUT_MS)
      if (note.status < 200 || note.status >= 300) throw this.fail(note)
      this.connected = true
      return toolsFromResult(this.config, await this.request('tools/list', {}))
    } catch (err) {
      this.connected = false
      await this.closeSession()
      if (err instanceof McpAuthRequired) throw err
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`Failed to connect to MCP server "${this.config.name}": ${reason}`)
    }
  }

  async callTool(name: string, args: ToolArgs): Promise<string> {
    if (!this.connected) throw new Error('Not connected')
    return formatToolResult(await this.request('tools/call', { name, arguments: args }))
  }

  isConnected() { return this.connected }

  async disconnect() {
    this.connected = false
    await this.closeSession()
  }

  private async closeSession() {
    const session = this.sessionId
    this.sessionId = null
    if (!session || !isTauri()) return
    try {
      await backendCall('studio_mcp_http_request', {
        method: 'DELETE', url: this.config.url, headers: await this.headerList().catch(() => [] as [string, string][]), sessionId: session, body: '', timeoutSecs: 10,
      })
    } catch (err) { log.warn(`[MCP:${this.config.name}] could not end the remote session`, { err: String(err) }) }
  }
}
