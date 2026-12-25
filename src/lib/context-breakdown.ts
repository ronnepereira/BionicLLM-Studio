/**
 * What the context of a chat is made of (4.0.28, the "Contexto" side tab).
 *
 * Pure: the panel hands in the stored messages and a few measured numbers, and
 * gets back plain figures to draw. Nothing here reads a store.
 *
 * Honesty rules, because this is a meter people act on:
 *  - `used` is whatever the app's own meter says (computeContextFill). The
 *    breakdown never invents a second total; the configuration part is simply
 *    what is left once the conversation is taken out, so the parts always add
 *    up to `used`.
 *  - Reasoning is shown but NOT counted: it is not sent back to the model.
 *  - Sizes of single messages are estimates (estimateTokens); only the anchor
 *    (`used`) may be a number the model reported.
 */
import { estimateTokens } from './context-compaction'

export interface BreakdownMessage {
  role: string
  content: string
  thinking?: string
  toolCallSummary?: string
  hidden?: boolean
  files?: { summary: string }[]
  tool_calls?: { id?: string; function: { name: string; arguments: Record<string, unknown> } }[]
  tool_call_id?: string
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number; estimated?: boolean }
}

export type SessionGroupId = 'reasoning' | 'messages' | 'files' | 'shell' | 'tools'
export type ConfigGroupId = 'skills' | 'catalog' | 'system'

export interface BreakdownGroup<Id extends string> { id: Id; tokens: number }
export interface TimelinePoint { index: number; prompt: number; added: number }

export interface ContextBreakdown {
  used: number
  window: number
  /** 0..100, one decimal at most. */
  percent: number
  /** Parts of the conversation that ride in every request. */
  session: BreakdownGroup<SessionGroupId>[]
  /** Reasoning: shown, never part of `used`. */
  reasoningTokens: number
  /** What is left of `used` after the conversation: split into config parts. */
  config: BreakdownGroup<ConfigGroupId>[]
  timeline: TimelinePoint[]
}

const SHELL = /shell|bash|command|terminal|exec|powershell|cmd|run_/i
const FILES = /file|read|write|edit|patch|dir|glob|grep|ls\b|list|path/i

/** Which part a tool (by name) belongs to. */
export function toolGroup(name: string | undefined): SessionGroupId {
  if (!name) return 'tools'
  if (SHELL.test(name)) return 'shell'
  if (FILES.test(name)) return 'files'
  return 'tools'
}

export interface BreakdownInput {
  messages: readonly BreakdownMessage[]
  used: number
  window: number
  /** Tokens of the tool catalog of the last request (0 when unknown). */
  toolsTokens?: number
  /** Tokens of the skills that are switched on (0 when none). */
  skillsTokens?: number
}

export function computeContextBreakdown(input: BreakdownInput): ContextBreakdown {
  const used = Math.max(0, Math.round(input.used))
  const window = Math.max(0, Math.round(input.window))
  const totals: Record<SessionGroupId, number> = { reasoning: 0, messages: 0, files: 0, shell: 0, tools: 0 }

  // tool call id -> tool name, so a result lands in the part its call belongs to.
  const names = new Map<string, string>()
  for (const m of input.messages) {
    for (const call of m.tool_calls ?? []) if (call.id) names.set(call.id, call.function.name)
  }

  for (const m of input.messages) {
    if (m.role === 'system') continue // app notices are never sent
    if (m.thinking) totals.reasoning += estimateTokens(m.thinking)
    if (m.role === 'tool') {
      totals[toolGroup(m.tool_call_id ? names.get(m.tool_call_id) : undefined)] += estimateTokens(m.content) + 4
      continue
    }
    const files = (m.files ?? []).reduce((sum, f) => sum + estimateTokens(f.summary), 0)
    totals.files += files
    totals.messages += Math.max(0, estimateTokens(m.content) - files) + 4
    if (m.toolCallSummary) totals.messages += estimateTokens(m.toolCallSummary)
    for (const call of m.tool_calls ?? []) {
      totals[toolGroup(call.function.name)] += estimateTokens(JSON.stringify(call.function.arguments ?? {}))
    }
  }

  const counted: SessionGroupId[] = ['messages', 'files', 'shell', 'tools']
  const sessionTotal = counted.reduce((sum, id) => sum + totals[id], 0)
  // Estimates can overshoot a measured `used`; the parts may never exceed it.
  const scale = sessionTotal > used && sessionTotal > 0 ? used / sessionTotal : 1
  const session = counted.map((id) => ({ id, tokens: Math.round(totals[id] * scale) }))
  const sessionShown = session.reduce((sum, g) => sum + g.tokens, 0)

  let left = Math.max(0, used - sessionShown)
  const catalog = Math.min(Math.max(0, Math.round(input.toolsTokens ?? 0)), left)
  left -= catalog
  const skills = Math.min(Math.max(0, Math.round(input.skillsTokens ?? 0)), left)
  left -= skills
  const config: BreakdownGroup<ConfigGroupId>[] = [
    { id: 'skills', tokens: skills },
    { id: 'catalog', tokens: catalog },
    { id: 'system', tokens: left },
  ]

  const timeline: TimelinePoint[] = []
  let previous = 0
  let index = 0
  for (const m of input.messages) {
    const prompt = m.role === 'assistant' ? m.usage?.promptTokens ?? 0 : 0
    if (prompt <= 0 || m.usage?.estimated) continue
    index += 1
    timeline.push({ index, prompt, added: Math.max(0, prompt - previous) })
    previous = prompt
  }

  return {
    used,
    window,
    percent: window > 0 ? Math.min(100, Math.round((used / window) * 1000) / 10) : 0,
    session,
    reasoningTokens: totals.reasoning,
    config,
    timeline,
  }
}
