/**
 * Fallback model on HTTP 429 (4.0.25).
 *
 * When the chosen model answers "too many requests" (and the short retry in
 * api/providers/retry.ts did not clear it), the same request goes to the next
 * model of the person's fallback list, up to MAX_FALLBACK_MODELS of them.
 *
 * Rules, narrow on purpose:
 *  - Only a rate-limit refusal (status 429 or code `rate_limit`) moves on.
 *    Any other error is the request's own problem and surfaces unchanged.
 *  - Only BEFORE the first chunk of an answer. Once words are flowing, a switch
 *    would splice two models into one reply, so the error surfaces instead.
 *  - Stop (abort) ends the walk.
 *  - A model never appears twice: the primary and repeats are dropped.
 *
 * Pure: the registry hands in the list and the resolver, so this file imports
 * no store and no provider.
 */
import type { ChatMessage, ChatOptions, ChatStreamChunk, ProviderClient, ToolDefinition } from '../api/providers/types'

export const MAX_FALLBACK_MODELS = 5

/** The saved list as the app uses it: strings only, no repeats, at most five. */
export function normalizeFallbackChain(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const name = item.trim()
    if (name && !out.includes(name)) out.push(name)
    if (out.length === MAX_FALLBACK_MODELS) break
  }
  return out
}

/** The list a request to `primary` walks: the saved list without `primary` itself. */
export function chainFor(primary: string, saved: unknown): string[] {
  return normalizeFallbackChain(saved).filter((name) => name !== primary)
}

export function isRateLimited(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { status?: unknown; code?: unknown }
  return e.status === 429 || e.code === 'rate_limit'
}

export interface FallbackTarget { provider: ProviderClient; modelId: string; name: string }

type ToolsResult = Awaited<ReturnType<ProviderClient['chatWithTools']>>

/**
 * `provider` serving `modelId` with the models of `chain` behind it. `resolve`
 * turns a stored model name into a provider and model id (null when it no
 * longer exists, which is skipped); `onSwitch` is told about each move.
 */
export function withModelFallback(
  provider: ProviderClient,
  chain: readonly string[],
  resolve: (name: string) => FallbackTarget | null,
  onSwitch?: (from: string, to: string) => void,
): ProviderClient {
  if (chain.length === 0) return provider

  const targets = (): FallbackTarget[] => {
    const out: FallbackTarget[] = []
    for (const name of chain) {
      try {
        const t = resolve(name)
        if (t) out.push(t)
      } catch { /* a model that no longer resolves is skipped */ }
    }
    return out
  }

  async function* stream(model: string, messages: ChatMessage[], options?: ChatOptions): AsyncGenerator<ChatStreamChunk> {
    const rest = targets()
    let current: { provider: ProviderClient; modelId: string; name: string } = { provider, modelId: model, name: model }
    for (;;) {
      let started = false
      try {
        for await (const chunk of current.provider.chatStream(current.modelId, messages, options)) {
          started = true
          yield chunk
        }
        return
      } catch (err) {
        const next = rest.shift()
        if (started || !next || !isRateLimited(err) || options?.signal?.aborted) throw err
        onSwitch?.(current.name, next.name)
        current = next
      }
    }
  }

  async function withTools(model: string, messages: ChatMessage[], tools: ToolDefinition[], options?: ChatOptions): Promise<ToolsResult> {
    const rest = targets()
    let current: { provider: ProviderClient; modelId: string; name: string } = { provider, modelId: model, name: model }
    for (;;) {
      try {
        return await current.provider.chatWithTools(current.modelId, messages, tools, options)
      } catch (err) {
        const next = rest.shift()
        if (!next || !isRateLimited(err) || options?.signal?.aborted) throw err
        onSwitch?.(current.name, next.name)
        current = next
      }
    }
  }

  return new Proxy(provider, {
    get(target, prop) {
      if (prop === 'chatStream') return stream
      if (prop === 'chatWithTools') return withTools
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

