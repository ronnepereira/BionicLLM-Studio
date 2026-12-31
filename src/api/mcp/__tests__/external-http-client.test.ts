import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], handler: (_a: Record<string, unknown>) => ({ status: 200, session_id: null, content_type: 'application/json', body: '' }) as Record<string, unknown> }))
vi.mock('../../backend', () => ({
  isTauri: () => true,
  backendCall: vi.fn(async (_cmd: string, args: Record<string, unknown>) => { h.calls.push(args); return h.handler(args) }),
}))

import { MCPHttpClient, pickRpcMessage } from '../external-http-client'

const config = { id: 'r1', name: 'Remoto', command: '', args: [], url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer t' }, enabled: true }
const json = (body: unknown, extra: Record<string, unknown> = {}) => ({ status: 200, session_id: null, content_type: 'application/json', body: JSON.stringify(body), ...extra })

beforeEach(() => { h.calls = [] })

describe('pickRpcMessage', () => {
  it('lê JSON puro, lote e eventos SSE, e ignora mensagens de outro id', () => {
    expect(pickRpcMessage('application/json', '{"jsonrpc":"2.0","id":2,"result":1}', 2)).toMatchObject({ result: 1 })
    expect(pickRpcMessage('application/json', '[{"id":1,"result":"a"},{"id":2,"result":"b"}]', 2)).toMatchObject({ result: 'b' })
    const sse = 'event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0","id":3,"result":{"ok":true}}\r\n\r\n'
    expect(pickRpcMessage('text/event-stream', sse, 3)).toMatchObject({ result: { ok: true } })
    expect(pickRpcMessage('text/event-stream', sse, 9)).toBeNull()
    expect(pickRpcMessage('application/json', 'não é json', 1)).toBeNull()
    expect(pickRpcMessage('application/json', '', 1)).toBeNull()
  })
})

describe('MCPHttpClient', () => {
  it('inicia a sessão, guarda o id da sessão e lista e chama ferramentas', async () => {
    h.handler = args => {
      const body = args.body ? JSON.parse(String(args.body)) : {}
      if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } }, { session_id: 'sess-1' })
      if (body.method === 'notifications/initialized') return { status: 202, session_id: null, content_type: '', body: '' }
      if (body.method === 'tools/list') return json({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'buscar', description: 'Busca', inputSchema: { type: 'object', properties: {} } }] } })
      if (body.method === 'tools/call') return { status: 200, session_id: null, content_type: 'text/event-stream', body: `data: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'achei' }] } })}\n\n` }
      return json({})
    }
    const client = new MCPHttpClient(config)
    const tools = await client.connect()
    expect(tools).toMatchObject([{ name: 'buscar', serverId: 'r1', source: 'external' }])
    expect(client.isConnected()).toBe(true)
    expect(await client.callTool('buscar', { q: 'x' })).toBe('achei')
    const last = h.calls[h.calls.length - 1]
    expect(last).toMatchObject({ method: 'POST', url: 'https://mcp.example.com/mcp', sessionId: 'sess-1' })
    expect(last.headers).toEqual([['Authorization', 'Bearer t'], ['MCP-Protocol-Version', '2025-06-18']])
    await client.disconnect()
    expect(h.calls[h.calls.length - 1]).toMatchObject({ method: 'DELETE', sessionId: 'sess-1' })
    expect(client.isConnected()).toBe(false)
    await expect(client.callTool('buscar', {})).rejects.toThrow('Not connected')
  })

  it('explica o 401 e não deixa o servidor "conectado"', async () => {
    h.handler = () => ({ status: 401, session_id: null, content_type: '', body: '' })
    const client = new MCPHttpClient(config)
    await expect(client.connect()).rejects.toThrow(/recusou o acesso/)
    expect(client.isConnected()).toBe(false)
  })

  it('mostra o erro JSON-RPC do servidor', async () => {
    h.handler = args => json({ jsonrpc: '2.0', id: JSON.parse(String(args.body)).id, error: { code: -1, message: 'sem permissão' } })
    await expect(new MCPHttpClient(config).connect()).rejects.toThrow('sem permissão')
  })
})
