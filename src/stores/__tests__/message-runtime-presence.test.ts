import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMessageRuntime } from '../createMessageRuntime'
import { useAgentProfileStore } from '../agentProfileStore'
import { useChatStore } from '../chatStore'

const run = vi.hoisted(() => ({ runMessagingAgent: vi.fn(), validateMessagingModel: vi.fn() }))
vi.mock('../../api/agents/message-agent', () => run)
vi.mock('../../lib/skill-model-budget', () => ({ skillBudgetForModel: async () => undefined }))
const agent = { id: 'agent', name: 'A', instructions: 'x', model: 'openai::m' }

function build(natural: 'off' | 'standard' | 'max', generation: () => Promise<unknown>) {
  let release: (() => void) | undefined
  const config = { chats: ['c'], agent_id: 'agent', auto_reply: true, natural }
  let delivered = false
  const api = {
    available: () => true,
    runtime: async () => ({ active: true, saved: { config, history: [] } }),
    start: vi.fn(async () => 'sessao'),
    stop: vi.fn(async () => { release?.() }),
    setAuto: vi.fn(),
    presence: vi.fn(async () => {}),
    poll: vi.fn(() => {
      if (!delivered) { delivered = true; return Promise.resolve({ id: 'm1', chat_id: 'c', text: 'Oi', received_at: 1, status: 'processing', reply: null, conversation_id: null }) }
      return new Promise<null>(resolve => { release = () => resolve(null) })
    }),
    finish: vi.fn(async () => {}), send: vi.fn(), discard: vi.fn(),
  }
  run.runMessagingAgent.mockImplementation(generation)
  return { api, store: createMessageRuntime<string>('WhatsApp', api as never), config }
}

beforeEach(() => {
  vi.useFakeTimers()
  useAgentProfileStore.setState({ profiles: [agent] } as never)
  vi.spyOn(useChatStore.persist, 'hasHydrated').mockReturnValue(true)
})
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

it('marca como lida, mostra digitando durante a geração e para ao terminar', async () => {
  const { api, store, config } = build('standard', () => new Promise(resolve => setTimeout(() => resolve({ reply: 'Olá!', conversationId: 'c1' }), 9_000)))
  await store.getState().start(config as never, agent as never)
  await vi.advanceTimersByTimeAsync(10)
  expect(api.presence).toHaveBeenCalledWith('sessao', 'm1', 'read')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(api.presence).toHaveBeenCalledWith('sessao', 'm1', 'typing')
  await vi.advanceTimersByTimeAsync(7_000)
  expect(api.finish).toHaveBeenCalledWith('sessao', 'm1', 'Olá!', 'c1')
  const calls = api.presence.mock.calls.length
  await vi.advanceTimersByTimeAsync(30_000)
  expect(api.presence.mock.calls.length).toBe(calls)
  await store.getState().stop()
})

it('com a naturalidade desligada não envia nenhum sinal de presença', async () => {
  const { api, store, config } = build('off', async () => ({ reply: 'Olá!', conversationId: 'c1' }))
  await store.getState().start(config as never, agent as never)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(api.presence).not.toHaveBeenCalled()
  expect(api.finish).toHaveBeenCalled()
  await store.getState().stop()
})
