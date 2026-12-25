import { describe, expect, it } from 'vitest'
import { computeContextBreakdown, toolGroup, type BreakdownMessage } from '../context-breakdown'

const text = (n: number) => 'palavra '.repeat(n)

describe('toolGroup', () => {
  it('sorts tools by name', () => {
    expect(toolGroup('run_command')).toBe('shell')
    expect(toolGroup('read_file')).toBe('files')
    expect(toolGroup('web_search')).toBe('tools')
    expect(toolGroup(undefined)).toBe('tools')
  })
})

describe('computeContextBreakdown', () => {
  const messages: BreakdownMessage[] = [
    { role: 'user', content: text(50) },
    { role: 'assistant', content: text(30), thinking: text(200), tool_calls: [{ id: 'a', function: { name: 'run_command', arguments: { cmd: 'ls' } } }], usage: { promptTokens: 9000, completionTokens: 10, totalTokens: 9010 } },
    { role: 'tool', content: text(40), tool_call_id: 'a' },
    { role: 'assistant', content: text(20), usage: { promptTokens: 9400, completionTokens: 10, totalTokens: 9410 } },
    { role: 'system', content: text(500) },
  ]

  it('parts add up to the measured total and reasoning is left out of it', () => {
    const b = computeContextBreakdown({ messages, used: 9500, window: 100000, toolsTokens: 1700, skillsTokens: 3000 })
    const sum = b.session.reduce((s, g) => s + g.tokens, 0) + b.config.reduce((s, g) => s + g.tokens, 0)
    expect(sum).toBe(9500)
    expect(b.reasoningTokens).toBeGreaterThan(0)
    expect(b.percent).toBe(9.5)
    expect(b.config.find((g) => g.id === 'catalog')?.tokens).toBe(1700)
    expect(b.config.find((g) => g.id === 'skills')?.tokens).toBe(3000)
  })
  it('puts a tool result in the part of its call', () => {
    const b = computeContextBreakdown({ messages, used: 9500, window: 100000 })
    expect(b.session.find((g) => g.id === 'shell')!.tokens).toBeGreaterThan(30)
  })
  it('app notices (role system) cost nothing', () => {
    const a = computeContextBreakdown({ messages, used: 9500, window: 1 })
    const b = computeContextBreakdown({ messages: messages.slice(0, 4), used: 9500, window: 1 })
    expect(a.session).toEqual(b.session)
  })
  it('never lets estimates exceed a smaller measured total', () => {
    const b = computeContextBreakdown({ messages, used: 50, window: 1000, toolsTokens: 999, skillsTokens: 999 })
    expect(b.session.reduce((s, g) => s + g.tokens, 0) + b.config.reduce((s, g) => s + g.tokens, 0)).toBeLessThanOrEqual(51)
    expect(b.config.every((g) => g.tokens >= 0)).toBe(true)
  })
  it('timeline: what each reported request added', () => {
    const b = computeContextBreakdown({ messages, used: 9500, window: 100000 })
    expect(b.timeline).toEqual([{ index: 1, prompt: 9000, added: 9000 }, { index: 2, prompt: 9400, added: 400 }])
  })
  it('timeline: a drop after compaction adds zero, estimates are skipped', () => {
    const m: BreakdownMessage[] = [
      { role: 'assistant', content: 'a', usage: { promptTokens: 9000, completionTokens: 1, totalTokens: 9001 } },
      { role: 'assistant', content: 'b', usage: { promptTokens: 3000, completionTokens: 1, totalTokens: 3001 } },
      { role: 'assistant', content: 'c', usage: { promptTokens: 5000, completionTokens: 1, totalTokens: 5001, estimated: true } },
    ]
    expect(computeContextBreakdown({ messages: m, used: 3000, window: 10000 }).timeline.map((t) => t.added)).toEqual([9000, 0])
  })
  it('no window, no percent', () => {
    expect(computeContextBreakdown({ messages: [], used: 10, window: 0 }).percent).toBe(0)
  })
})
