import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: Record<string, unknown> }[],
  vault: new Map<string, string>(),
  opened: [] as string[],
  callbackQuery: (_url: string): string => '',
  handler: (_cmd: string, _args: Record<string, unknown>) => ({}) as Record<string, unknown>,
}))
vi.mock('../../backend', () => ({
  isTauri: () => true,
  backendCall: vi.fn(async (cmd: string, args: Record<string, unknown>) => { h.calls.push({ cmd, args }); return h.handler(cmd, args) }),
  oauthStart: vi.fn(async () => 17872),
  oauthWait: vi.fn(async () => h.callbackQuery(h.opened[h.opened.length - 1] ?? '')),
  openExternal: vi.fn(async (url: string) => { h.opened.push(url) }),
  secretParkGet: vi.fn(async (id: string) => h.vault.get(id) ?? null),
  secretParkSet: vi.fn(async (id: string, value: string) => { h.vault.set(id, value) }),
  secretParkDelete: vi.fn(async (id: string) => { h.vault.delete(id) }),
}))

import { applyTokenResponse, authorizationUrl, endpointOk, getAccessToken, loadRecord, makePkce, parseCallback, parseWwwAuthenticate, signIn, signOut, vaultId } from '../oauth'

const server = { id: 'srv-1', name: 'Remoto', command: '', args: [], url: 'https://mcp.example.com/mcp', oauth: {}, enabled: true }
const ok = (body: unknown, status = 200) => ({ status, www_authenticate: null, body: JSON.stringify(body) })

beforeEach(() => { h.calls = []; h.vault.clear(); h.opened = [] })

describe('partes puras', () => {
  it('lê o WWW-Authenticate', () => {
    expect(parseWwwAuthenticate('Bearer resource_metadata="https://a.com/.well-known/oauth-protected-resource", scope="read write"')).toEqual({ resourceMetadata: 'https://a.com/.well-known/oauth-protected-resource', scope: 'read write' })
    expect(parseWwwAuthenticate(null)).toEqual({})
  })
  it('só aceita endereços https (http só se o MCP for local)', () => {
    expect(endpointOk('https://a.com/token', 'https://mcp.example.com')).toBe(true)
    expect(endpointOk('http://localhost:9/token', 'https://mcp.example.com')).toBe(false)
    expect(endpointOk('http://localhost:9/token', 'http://localhost:3000/mcp')).toBe(true)
    expect(endpointOk('http://10.0.0.1/token', 'http://localhost:3000/mcp')).toBe(false)
    expect(endpointOk(42, 'https://a.com')).toBe(false)
  })
  it('PKCE: o desafio é o SHA-256 do verificador em base64url', async () => {
    const { verifier, challenge } = await makePkce()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
    expect(challenge).toBe(btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
  })
  it('monta a URL de autorização com PKCE, estado e resource', () => {
    const url = new URL(authorizationUrl({ endpoint: 'https://as.example.com/authorize', clientId: 'c1', redirectUri: 'http://127.0.0.1:17872/callback', state: 's', challenge: 'ch', resource: 'https://mcp.example.com/mcp', scope: 'read' }))
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: 'code', client_id: 'c1', state: 's', code_challenge: 'ch', code_challenge_method: 'S256', resource: 'https://mcp.example.com/mcp', scope: 'read' })
  })
  it('retorno do navegador', () => {
    expect(parseCallback('code=abc&state=x')).toEqual({ code: 'abc', state: 'x' })
    expect(parseCallback('error=access_denied&error_description=negado')).toMatchObject({ error: 'negado' })
  })
  it('resposta de token: validade, refresh antigo mantido e erros', () => {
    const base = { clientId: 'c', tokenEndpoint: 'https://as/token', resource: 'r', refreshToken: 'velho' }
    expect(applyTokenResponse(base, '{"access_token":"a","token_type":"Bearer","expires_in":100}', 1000)).toMatchObject({ accessToken: 'a', refreshToken: 'velho', expiresAt: 101_000 })
    expect(applyTokenResponse(base, '{"access_token":"a","refresh_token":"novo"}', 0)).toMatchObject({ refreshToken: 'novo', expiresAt: undefined })
    expect(() => applyTokenResponse(base, '{"error":"invalid_grant","error_description":"vencido"}', 0)).toThrow('vencido')
    expect(() => applyTokenResponse(base, '{"access_token":"a","token_type":"mac"}', 0)).toThrow()
    expect(() => applyTokenResponse(base, 'html', 0)).toThrow()
  })
  it('id do cofre só tem letras minúsculas, números e hífen', () => {
    for (const id of ['srv-1', 'Plugin:Servidor/ÀÉ', 'x'.repeat(200)]) expect(vaultId(id)).toMatch(/^[a-z0-9-]{1,64}$/)
    expect(vaultId('a')).not.toBe(vaultId('b'))
  })
})

describe('signIn', () => {
  const prepare = () => {
    h.handler = (cmd, args) => {
      if (cmd === 'studio_mcp_http_request') return { status: 401, www_authenticate: 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"', session_id: null, content_type: '', body: '' }
      const url = String(args.url)
      if (url.endsWith('/oauth-protected-resource')) return ok({ authorization_servers: ['https://as.example.com'], scopes_supported: ['read'] })
      if (url.endsWith('/oauth-authorization-server')) return ok({ authorization_endpoint: 'https://as.example.com/authorize', token_endpoint: 'https://as.example.com/token', registration_endpoint: 'https://as.example.com/register', code_challenge_methods_supported: ['S256'] })
      if (url.endsWith('/register')) return ok({ client_id: 'cli-9' }, 201)
      if (url.endsWith('/token')) return ok({ access_token: 'AT', refresh_token: 'RT', token_type: 'Bearer', expires_in: 3600 })
      return ok({}, 404)
    }
    h.callbackQuery = url => `code=CODE123&state=${new URL(url).searchParams.get('state')}`
  }

  it('descobre, registra, abre o navegador com PKCE e guarda o token no cofre', async () => {
    prepare()
    await signIn(server)
    const authUrl = new URL(h.opened[0])
    expect(authUrl.origin + authUrl.pathname).toBe('https://as.example.com/authorize')
    expect(authUrl.searchParams.get('client_id')).toBe('cli-9')
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:17872/callback')
    expect(authUrl.searchParams.get('scope')).toBe('read')
    const register = h.calls.find(call => String(call.args.url).endsWith('/register'))!
    expect(JSON.parse(String(register.args.json)).redirect_uris).toHaveLength(3)
    const token = h.calls.find(call => String(call.args.url).endsWith('/token'))!
    const form = Object.fromEntries(token.args.form as [string, string][])
    expect(form).toMatchObject({ grant_type: 'authorization_code', code: 'CODE123', client_id: 'cli-9', redirect_uri: 'http://127.0.0.1:17872/callback', resource: 'https://mcp.example.com/mcp' })
    expect(form.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await loadRecord('srv-1')).toMatchObject({ accessToken: 'AT', refreshToken: 'RT', clientId: 'cli-9' })
    expect(await getAccessToken('srv-1')).toBe('AT')
  })

  it('recusa um retorno com estado diferente e não guarda nada', async () => {
    prepare()
    h.callbackQuery = () => 'code=X&state=outro'
    await expect(signIn(server)).rejects.toThrow(/não confere/)
    expect(await loadRecord('srv-1')).toBeNull()
  })

  it('mostra a recusa do usuário', async () => {
    prepare()
    h.callbackQuery = () => 'error=access_denied'
    await expect(signIn(server)).rejects.toThrow(/recusado/)
  })

  it('usa o Client ID informado em vez de registrar', async () => {
    prepare()
    await signIn({ ...server, oauth: { clientId: 'meu-cliente' } })
    expect(h.calls.some(call => String(call.args.url).endsWith('/register'))).toBe(false)
    expect(new URL(h.opened[0]).searchParams.get('client_id')).toBe('meu-cliente')
  })

  it('ignora endereços de login que não são https', async () => {
    prepare()
    const base = h.handler
    h.handler = (cmd, args) => String(args.url).endsWith('/oauth-authorization-server')
      ? ok({ authorization_endpoint: 'http://localhost:1/authorize', token_endpoint: 'http://localhost:1/token' }) : base(cmd, args)
    await signIn(server)
    // Cai nos caminhos padrão do servidor de login em https.
    expect(new URL(h.opened[0]).origin).toBe('https://as.example.com')
  })
})

describe('token guardado', () => {
  const stored = { clientId: 'c', tokenEndpoint: 'https://as.example.com/token', resource: 'r', accessToken: 'velho', refreshToken: 'RT', expiresAt: Date.now() - 1000 }
  it('renova sozinho quando vence', async () => {
    h.vault.set(vaultId('srv-1'), JSON.stringify(stored))
    h.handler = () => ok({ access_token: 'novo', expires_in: 3600 })
    expect(await getAccessToken('srv-1')).toBe('novo')
    expect(JSON.parse(h.vault.get(vaultId('srv-1'))!)).toMatchObject({ accessToken: 'novo', refreshToken: 'RT' })
  })
  it('sem como renovar, pede login (null)', async () => {
    h.vault.set(vaultId('srv-1'), JSON.stringify({ ...stored, refreshToken: undefined }))
    expect(await getAccessToken('srv-1')).toBeNull()
    h.handler = () => ok({ error: 'invalid_grant' }, 400)
    h.vault.set(vaultId('srv-1'), JSON.stringify(stored))
    expect(await getAccessToken('srv-1')).toBeNull()
  })
  it('sair apaga o cofre', async () => {
    h.vault.set(vaultId('srv-1'), JSON.stringify(stored))
    await signOut('srv-1')
    expect(await loadRecord('srv-1')).toBeNull()
  })
})
