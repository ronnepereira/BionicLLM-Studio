/**
 * Login OAuth para servidores MCP remotos (especificação de autorização do MCP).
 *
 * Fluxo: o servidor responde 401 → descobrimos o servidor de autorização (RFC 9728 e RFC 8414)
 * → registramos o app como cliente público (RFC 7591) → abrimos o navegador com PKCE (S256) →
 * o receptor local do app (127.0.0.1) recebe o código → trocamos pelo token. O token fica no
 * cofre do sistema (Windows/macOS), nunca em texto puro, e é renovado sozinho quando expira.
 * Todo o tráfego HTTP sai pelo Rust (`studio_oauth_http`) por causa do CORS.
 */
import { backendCall, isTauri, openExternal, oauthStart, oauthWait, secretParkDelete, secretParkGet, secretParkSet } from '../backend'
import { isRemoteUrl } from '../../lib/plugin-package'
import { isRecord } from '../../types/json-guards'
import type { MCPServerConfig } from './types'

/** O servidor pediu login e ainda não há token válido. */
export class McpAuthRequired extends Error {
  readonly wwwAuthenticate: string | null
  constructor(wwwAuthenticate: string | null = null) {
    super('O servidor pediu login. Use "Entrar" nesse servidor (ou informe um token no cabeçalho Authorization).')
    this.name = 'McpAuthRequired'
    this.wwwAuthenticate = wwwAuthenticate
  }
}

export interface OAuthRecord {
  clientId: string
  clientSecret?: string
  tokenEndpoint: string
  resource: string
  accessToken?: string
  refreshToken?: string
  /** Milissegundos desde 1970; ausente quando o servidor não informou validade. */
  expiresAt?: number
}

interface Discovery { authorizationEndpoint: string; tokenEndpoint: string; registrationEndpoint?: string; resource: string; scope?: string }
interface HttpReply { status: number; www_authenticate: string | null; body: string }

export const LOOPBACK_PORTS = [17872, 17873, 17874]
const EXPIRY_MARGIN_MS = 60_000
const LOGIN_TIMEOUT_SECS = 300

// ---- Funções puras ---------------------------------------------------------

const isLoopback = (raw: string) => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(raw).hostname) } catch { return false } }

/** Endereço aceito para etapas do login: https; http só quando o próprio servidor MCP é local. */
export function endpointOk(url: unknown, mcpUrl: string): url is string {
  return typeof url === 'string' && isRemoteUrl(url) && (url.startsWith('https:') || isLoopback(mcpUrl))
}

/** Lê `resource_metadata` e `scope` do cabeçalho WWW-Authenticate. */
export function parseWwwAuthenticate(header: string | null | undefined): { resourceMetadata?: string; scope?: string } {
  const out: { resourceMetadata?: string; scope?: string } = {}
  if (!header) return out
  const metadata = /resource_metadata="([^"]{1,2000})"/i.exec(header)
  const scope = /\bscope="([^"]{1,500})"/i.exec(header)
  if (metadata) out.resourceMetadata = metadata[1]
  if (scope) out.scope = scope[1]
  return out
}

export function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function makePkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}

export function authorizationUrl(input: { endpoint: string; clientId: string; redirectUri: string; state: string; challenge: string; resource: string; scope?: string }): string {
  const url = new URL(input.endpoint)
  const params: [string, string][] = [
    ['response_type', 'code'], ['client_id', input.clientId], ['redirect_uri', input.redirectUri], ['state', input.state],
    ['code_challenge', input.challenge], ['code_challenge_method', 'S256'], ['resource', input.resource],
  ]
  if (input.scope) params.push(['scope', input.scope])
  for (const [key, value] of params) url.searchParams.set(key, value)
  return url.toString()
}

/** `code`/`state`/`error` do retorno do navegador. */
export function parseCallback(query: string): { code?: string; state?: string; error?: string } {
  const params = new URLSearchParams(query.replace(/^\?/, ''))
  const error = params.get('error')
  return { code: params.get('code') ?? undefined, state: params.get('state') ?? undefined, ...(error ? { error: (params.get('error_description') || error).slice(0, 300) } : {}) }
}

/** Resposta do endpoint de token → registro atualizado. Mantém o refresh token antigo se o novo não vier. */
export function applyTokenResponse(record: OAuthRecord, body: string, now: number): OAuthRecord {
  let json: unknown
  try { json = JSON.parse(body) } catch { throw new Error('O servidor de login respondeu algo ilegível.') }
  if (!isRecord(json)) throw new Error('O servidor de login respondeu algo ilegível.')
  if (typeof json.error === 'string') throw new Error(`O servidor de login recusou: ${String(json.error_description ?? json.error).slice(0, 300)}`)
  if (typeof json.access_token !== 'string' || !json.access_token) throw new Error('O servidor de login não devolveu um token.')
  if (typeof json.token_type === 'string' && json.token_type.toLowerCase() !== 'bearer') throw new Error('O servidor de login devolveu um tipo de token que o app não suporta.')
  const expires = typeof json.expires_in === 'number' && json.expires_in > 0 ? now + json.expires_in * 1000 : undefined
  return {
    ...record,
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : record.refreshToken,
    expiresAt: expires,
  }
}

/** Id do cofre: só letras minúsculas, números e hífen (regra do cofre), sem colisão. */
export function vaultId(serverId: string): string {
  let hash = 5381
  for (const ch of serverId) hash = ((hash * 33) ^ ch.charCodeAt(0)) >>> 0
  const slug = serverId.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40)
  return `mcp-oauth-${slug}-${hash.toString(36)}`.slice(0, 64)
}

export const canonicalResource = (url: string) => { const parsed = new URL(url); parsed.hash = ''; return parsed.toString() }

// ---- Cofre -----------------------------------------------------------------

export async function loadRecord(serverId: string): Promise<OAuthRecord | null> {
  if (!isTauri()) return null
  try {
    const raw = await secretParkGet(vaultId(serverId))
    const json = raw ? JSON.parse(raw) : null
    return isRecord(json) && typeof json.clientId === 'string' && typeof json.tokenEndpoint === 'string' ? json as unknown as OAuthRecord : null
  } catch { return null }
}

async function saveRecord(serverId: string, record: OAuthRecord) {
  try { await secretParkSet(vaultId(serverId), JSON.stringify(record)) }
  catch { throw new Error('Não foi possível guardar o login no cofre do sistema.') }
}

export async function hasLogin(serverId: string): Promise<boolean> {
  return Boolean((await loadRecord(serverId))?.accessToken)
}

/** Esquece o token e o cliente registrado deste servidor. */
export async function signOut(serverId: string): Promise<void> {
  if (!isTauri()) return
  try { await secretParkDelete(vaultId(serverId)) } catch { /* sem cofre: nada guardado */ }
}

// ---- Rede ------------------------------------------------------------------

async function http(method: 'GET' | 'POST', url: string, extra: { form?: [string, string][]; json?: unknown } = {}): Promise<HttpReply> {
  if (!isTauri()) throw new Error('O login de servidores remotos só funciona no aplicativo instalado.')
  const reply = await backendCall<HttpReply>('studio_oauth_http', {
    method, url, form: extra.form ?? [], json: extra.json === undefined ? null : JSON.stringify(extra.json), bearer: null,
  })
  if (!isRecord(reply) || typeof reply.status !== 'number') throw new Error('Resposta inválida do servidor de login.')
  return reply
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const reply = await http('GET', url)
    if (reply.status !== 200) return null
    const json: unknown = JSON.parse(reply.body)
    return isRecord(json) ? json : null
  } catch { return null }
}

/** Pergunta ao servidor MCP (sem token) o que ele exige: devolve o WWW-Authenticate do 401. */
export async function probeAuthChallenge(url: string, headers: [string, string][] = []): Promise<string | null> {
  const reply = await backendCall<{ status: number; www_authenticate: string | null }>('studio_mcp_http_request', {
    method: 'POST', url, headers, sessionId: null, timeoutSecs: 20,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bionicllm-studio', version: '0' } } }),
  })
  return reply.www_authenticate ?? null
}

export async function discover(serverUrl: string, wwwAuthenticate: string | null): Promise<Discovery> {
  const resource = canonicalResource(serverUrl)
  const parsed = new URL(serverUrl)
  const challenge = parseWwwAuthenticate(wwwAuthenticate)
  const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')
  const candidates = [challenge.resourceMetadata, `${parsed.origin}/.well-known/oauth-protected-resource${path}`, `${parsed.origin}/.well-known/oauth-protected-resource`]
    .filter((url): url is string => endpointOk(url, serverUrl))
  let issuer = parsed.origin
  let scope = challenge.scope
  for (const url of candidates) {
    const meta = await getJson(url)
    if (!meta) continue
    const servers = Array.isArray(meta.authorization_servers) ? meta.authorization_servers : []
    if (endpointOk(servers[0], serverUrl)) issuer = (servers[0] as string).replace(/\/$/, '')
    if (!scope && Array.isArray(meta.scopes_supported)) scope = meta.scopes_supported.filter((item): item is string => typeof item === 'string').join(' ').slice(0, 500) || undefined
    break
  }
  const base = new URL(issuer)
  const issuerPath = base.pathname === '/' ? '' : base.pathname.replace(/\/$/, '')
  const metaUrls = [
    `${base.origin}/.well-known/oauth-authorization-server${issuerPath}`,
    `${base.origin}/.well-known/openid-configuration${issuerPath}`,
    `${issuer}/.well-known/openid-configuration`,
  ].filter(url => endpointOk(url, serverUrl))
  for (const url of metaUrls) {
    const meta = await getJson(url)
    if (!meta) continue
    if (Array.isArray(meta.code_challenge_methods_supported) && !meta.code_challenge_methods_supported.includes('S256')) {
      throw new Error('O servidor de login não aceita PKCE (S256), exigido pelo app.')
    }
    if (endpointOk(meta.authorization_endpoint, serverUrl) && endpointOk(meta.token_endpoint, serverUrl)) {
      return {
        authorizationEndpoint: meta.authorization_endpoint, tokenEndpoint: meta.token_endpoint, resource, scope,
        registrationEndpoint: endpointOk(meta.registration_endpoint, serverUrl) ? meta.registration_endpoint : undefined,
      }
    }
  }
  // Sem metadados: os caminhos padrão da especificação, na raiz do servidor de login.
  return { authorizationEndpoint: `${base.origin}/authorize`, tokenEndpoint: `${base.origin}/token`, registrationEndpoint: `${base.origin}/register`, resource, scope }
}

async function registerClient(endpoint: string): Promise<{ clientId: string; clientSecret?: string }> {
  const reply = await http('POST', endpoint, { json: {
    client_name: 'BionicLLM Studio', redirect_uris: LOOPBACK_PORTS.map(port => `http://127.0.0.1:${port}/callback`),
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
  } })
  let json: unknown = null
  try { json = JSON.parse(reply.body) } catch { /* tratado abaixo */ }
  if (reply.status < 200 || reply.status >= 300 || !isRecord(json) || typeof json.client_id !== 'string' || !json.client_id) {
    throw new Error('O servidor não aceitou o registro automático do app. Se ele fornece um Client ID, informe-o no servidor.')
  }
  return { clientId: json.client_id, clientSecret: typeof json.client_secret === 'string' ? json.client_secret : undefined }
}

function tokenForm(record: OAuthRecord, extra: [string, string][]): [string, string][] {
  const form: [string, string][] = [...extra, ['client_id', record.clientId], ['resource', record.resource]]
  if (record.clientSecret) form.push(['client_secret', record.clientSecret])
  return form
}

// ---- Fluxos ----------------------------------------------------------------

const logins = new Map<string, Promise<void>>()

/** Abre o navegador, espera o retorno e guarda o token. Só chamar por ação do usuário. */
export function signIn(server: MCPServerConfig, wwwAuthenticate?: string | null): Promise<void> {
  const running = logins.get(server.id)
  if (running) return running
  const job = runSignIn(server, wwwAuthenticate).finally(() => logins.delete(server.id))
  logins.set(server.id, job)
  return job
}

async function runSignIn(server: MCPServerConfig, wwwAuthenticate?: string | null): Promise<void> {
  if (!server.url || !isRemoteUrl(server.url)) throw new Error('Servidor sem endereço remoto válido.')
  const challenge = wwwAuthenticate === undefined ? await probeAuthChallenge(server.url) : wwwAuthenticate
  const found = await discover(server.url, challenge)
  const previous = await loadRecord(server.id)
  const sameServer = previous && previous.tokenEndpoint === found.tokenEndpoint
  let clientId = server.oauth?.clientId?.trim() || (sameServer ? previous.clientId : '')
  let clientSecret = sameServer && !server.oauth?.clientId ? previous.clientSecret : undefined
  if (!clientId) {
    if (!found.registrationEndpoint) throw new Error('Este servidor não permite registro automático. Informe o Client ID dele nas opções do servidor.')
    ;({ clientId, clientSecret } = await registerClient(found.registrationEndpoint))
  }
  let record: OAuthRecord = { clientId, clientSecret, tokenEndpoint: found.tokenEndpoint, resource: found.resource }

  const port = await oauthStart()
  const redirectUri = `http://127.0.0.1:${port}/callback`
  const { verifier, challenge: codeChallenge } = await makePkce()
  const state = base64Url(crypto.getRandomValues(new Uint8Array(16)))
  await openExternal(authorizationUrl({ endpoint: found.authorizationEndpoint, clientId, redirectUri, state, challenge: codeChallenge, resource: found.resource, scope: found.scope }))
  const back = parseCallback(await oauthWait(port, LOGIN_TIMEOUT_SECS))
  if (back.error) throw new Error(`O login foi recusado: ${back.error}`)
  if (back.state !== state) throw new Error('O retorno do login não confere com o pedido. Tente de novo.')
  if (!back.code) throw new Error('O servidor de login não devolveu o código.')

  const reply = await http('POST', found.tokenEndpoint, { form: tokenForm(record, [['grant_type', 'authorization_code'], ['code', back.code], ['redirect_uri', redirectUri], ['code_verifier', verifier]]) })
  record = applyTokenResponse(record, reply.body, Date.now())
  await saveRecord(server.id, record)
}

async function refresh(serverId: string, record: OAuthRecord): Promise<OAuthRecord | null> {
  if (!record.refreshToken) return null
  try {
    const reply = await http('POST', record.tokenEndpoint, { form: tokenForm(record, [['grant_type', 'refresh_token'], ['refresh_token', record.refreshToken]]) })
    if (reply.status < 200 || reply.status >= 300) return null
    const next = applyTokenResponse(record, reply.body, Date.now())
    await saveRecord(serverId, next)
    return next
  } catch { return null }
}

/** Token válido para usar agora (renova se estiver perto de vencer). `null` = precisa entrar de novo. */
export async function getAccessToken(serverId: string, forceRefresh = false): Promise<string | null> {
  const record = await loadRecord(serverId)
  if (!record?.accessToken) return null
  const expired = record.expiresAt !== undefined && record.expiresAt - EXPIRY_MARGIN_MS <= Date.now()
  if (!expired && !forceRefresh) return record.accessToken
  const next = await refresh(serverId, record)
  return next?.accessToken ?? null
}
