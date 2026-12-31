import { describe, expect, it, vi } from 'vitest'
import { createMessageRuntime } from '../createMessageRuntime'
import { useAgentProfileStore } from '../agentProfileStore'
import { useChatStore } from '../chatStore'

vi.mock('../../api/agents/message-agent', () => ({ runMessagingAgent: vi.fn(), validateMessagingModel: vi.fn() }))
const agent = { id: 'agent', name: 'A', instructions: 'x', model: 'openai::m' }

function adapter() {
  let rejectPoll: ((error: Error) => void) | undefined
  let config: { chats: string[]; agent_id: string; auto_reply: boolean; all_chats?: boolean } = { chats: [], agent_id: 'agent', auto_reply: false, all_chats: true }
  return {
    available: () => true,
    runtime: vi.fn(async () => ({ active: true, saved: { config, history: [] } })),
    start: vi.fn(async (next: typeof config) => { config = next; return 'session-1' }),
    stop: vi.fn(async () => { rejectPoll?.(new Error('stopped')) }),
    setAuto: vi.fn(async (value: boolean) => { config = { ...config, auto_reply: value } }),
    poll: () => new Promise<null>((_resolve, reject) => { rejectPoll = reject }),
    finish: vi.fn(), send: vi.fn(), discard: vi.fn(),
  }
}

describe('interruptor de resposta automática', () => {
  it('muda o envio automático com o receptor ligado, sem parar', async () => {
    useAgentProfileStore.setState({ profiles: [agent] } as never)
    vi.spyOn(useChatStore.persist, 'hasHydrated').mockReturnValue(true)
    const api = adapter()
    const store = createMessageRuntime<string>('WhatsApp', api)
    await store.getState().start({ chats: [], agent_id: 'agent', auto_reply: false, all_chats: true }, agent as never)
    expect(api.start).toHaveBeenCalledWith({ chats: [], agent_id: 'agent', auto_reply: false, all_chats: true })
    await store.getState().setAutoReply(true)
    expect(api.setAuto).toHaveBeenCalledWith(true)
    expect(store.getState().view?.saved.config.auto_reply).toBe(true)
    await store.getState().setAutoReply(false)
    expect(store.getState().view?.saved.config.auto_reply).toBe(false)
    expect(api.stop).not.toHaveBeenCalled()
    await store.getState().stop()
  })

  it('sem receptor ligado não faz nada', async () => {
    const api = adapter()
    const store = createMessageRuntime<string>('Telegram', api)
    await store.getState().setAutoReply(true)
    expect(api.setAuto).not.toHaveBeenCalled()
  })
})
