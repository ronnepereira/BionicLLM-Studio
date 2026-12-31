import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], token: 'T1' as string | null, refreshed: 'T2' as string | null, status: [] as number[] }))
vi.mock('../../backend', () => ({
  isTauri: () => true,
  backendCall: vi.fn(async (_cmd: string, args: Record<string, unknown>) => {
    h.calls.push(args)
    const status = h.status.shift() ?? 200
    const body = args.body ? JSON.parse(String(args.body)) : {}
    const result = body.method === 'tools/list' ? { tools: [] } : {}
    return { status, session_id: null, content_type: 'application/json', www_authenticate: status === 401 ? 'Bearer scope="x"' : null, body: JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) }
  }),
}))
vi.mock('../oauth', async importOriginal => ({
  ...(await importOriginal<typeof import('../oauth')>()),
  getAccessToken: vi.fn(async (_id: string, force?: boolean) => force ? h.refreshed : h.token),
}))

import { MCPHttpClient } from '../external-http-client'
import { McpAuthRequired } from '../oauth'

const base = { id: 'r1', name: 'Remoto', command: '', args: [], url: 'https://mcp.example.com/mcp', enabled: true }
beforeEach(() => { h.calls = []; h.token = 'T1'; h.refreshed = 'T2'; h.status = [] })

describe('MCPHttpClient com OAuth', () => {
  it('envia o token do login como Bearer', async () => {
    await new MCPHttpClient({ ...base, oauth: {} }).connect()
    expect(h.calls[0].headers).toEqual([['Authorization', 'Bearer T1']])
  })

  it('401 com token vencido: renova uma vez e repete', async () => {
    h.status = [401]
    await new MCPHttpClient({ ...base, oauth: {} }).connect()
    expect(h.calls[0].headers).toEqual([['Authorization', 'Bearer T1']])
    expect(h.calls[1].headers).toEqual([['Authorization', 'Bearer T2']])
  })

  it('sem login guardado, pede para entrar', async () => {
    h.token = null
    await expect(new MCPHttpClient({ ...base, oauth: {} }).connect()).rejects.toBeInstanceOf(McpAuthRequired)
    expect(h.calls).toHaveLength(0)
  })

  it('renovação não resolve: pede login e não fica em laço', async () => {
    h.status = [401, 401]
    h.refreshed = null
    await expect(new MCPHttpClient({ ...base, oauth: {} }).connect()).rejects.toBeInstanceOf(McpAuthRequired)
    expect(h.calls).toHaveLength(1)
  })

  it('servidor sem OAuth e sem token: 401 vira pedido de login; token fixo recusado vira erro claro', async () => {
    h.status = [401]
    await expect(new MCPHttpClient(base).connect()).rejects.toBeInstanceOf(McpAuthRequired)
    h.status = [401]
    await expect(new MCPHttpClient({ ...base, headers: { Authorization: 'Bearer x' } }).connect()).rejects.toThrow(/recusou o acesso/)
    expect(h.calls.at(-1)?.headers).toEqual([['Authorization', 'Bearer x']])
  })
})
