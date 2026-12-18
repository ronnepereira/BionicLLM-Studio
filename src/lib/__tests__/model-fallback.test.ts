import { describe, expect, it } from 'vitest'
import { chainFor, isRateLimited, normalizeFallbackChain, withModelFallback, MAX_FALLBACK_MODELS } from '../model-fallback'
import type { ProviderClient } from '../../api/providers/types'

const err429 = Object.assign(new Error('429'), { status: 429 })

function fake(name: string, behaviour: 'ok' | '429' | '500' | 'late429'): ProviderClient {
  return {
    id: 'openai',
    async *chatStream() {
      if (behaviour === '429') throw err429
      if (behaviour === '500') throw Object.assign(new Error('boom'), { status: 500 })
      yield { content: name } as never
      if (behaviour === 'late429') throw err429
    },
    async chatWithTools() {
      if (behaviour === '429') throw err429
      return { content: name, toolCalls: [] }
    },
  } as unknown as ProviderClient
}

async function collect(p: ProviderClient) {
  const out: string[] = []
  for await (const c of p.chatStream('m', [])) out.push((c as unknown as { content: string }).content)
  return out
}

describe('fallback list', () => {
  it('keeps strings, drops repeats and caps at five', () => {
    expect(normalizeFallbackChain(['a', ' a ', 'b', 3, '', 'c', 'd', 'e', 'f', 'g'])).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(normalizeFallbackChain('x')).toEqual([])
    expect(normalizeFallbackChain(Array(20).fill(0).map((_, i) => 'm' + i))).toHaveLength(MAX_FALLBACK_MODELS)
  })
  it('never lists the primary model again', () => {
    expect(chainFor('a', ['a', 'b'])).toEqual(['b'])
  })
  it('knows a rate limit', () => {
    expect(isRateLimited(err429)).toBe(true)
    expect(isRateLimited({ code: 'rate_limit' })).toBe(true)
    expect(isRateLimited(Object.assign(new Error(), { status: 500 }))).toBe(false)
    expect(isRateLimited(null)).toBe(false)
  })
})

describe('withModelFallback', () => {
  const resolver = (map: Record<string, ProviderClient>) => (name: string) => (map[name] ? { provider: map[name], modelId: name, name } : null)

  it('moves to the next model on 429 before any word', async () => {
    const switches: string[] = []
    const p = withModelFallback(fake('A', '429'), ['B'], resolver({ B: fake('B', 'ok') }), (f, t) => switches.push(`${f}>${t}`))
    expect(await collect(p)).toEqual(['B'])
    expect(switches).toEqual(['m>B'])
  })
  it('walks several models in order, skipping missing ones', async () => {
    const p = withModelFallback(fake('A', '429'), ['gone', 'B', 'C'], resolver({ B: fake('B', '429'), C: fake('C', 'ok') }))
    expect(await collect(p)).toEqual(['C'])
  })
  it('surfaces the error when every model is limited', async () => {
    const p = withModelFallback(fake('A', '429'), ['B'], resolver({ B: fake('B', '429') }))
    await expect(collect(p)).rejects.toBe(err429)
  })
  it('does not switch for other errors or once the answer started', async () => {
    await expect(collect(withModelFallback(fake('A', '500'), ['B'], resolver({ B: fake('B', 'ok') })))).rejects.toThrow('boom')
    await expect(collect(withModelFallback(fake('A', 'late429'), ['B'], resolver({ B: fake('B', 'ok') })))).rejects.toBe(err429)
  })
  it('does not switch after Stop', async () => {
    const ctl = new AbortController(); ctl.abort()
    const p = withModelFallback(fake('A', '429'), ['B'], resolver({ B: fake('B', 'ok') }))
    const run = async () => { for await (const _ of p.chatStream('m', [], { signal: ctl.signal })) void _ }
    await expect(run()).rejects.toBe(err429)
  })
  it('covers tool calls too, and keeps other methods bound', async () => {
    const base = fake('A', '429') as ProviderClient & { id: string }
    const p = withModelFallback(base, ['B'], resolver({ B: fake('B', 'ok') }))
    expect((await p.chatWithTools('m', [], [])).content).toBe('B')
    expect(p.id).toBe('openai')
  })
  it('is the provider itself with an empty list', () => {
    const base = fake('A', 'ok')
    expect(withModelFallback(base, [], () => null)).toBe(base)
  })
})
