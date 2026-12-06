import { beforeEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ window: 1000000, local: false, model: '', settings: { contextDecay: true, smallModelMode: false, codexSendWindowTokens: 0 } }))
vi.mock('../context-compaction', () => ({ getChatWindowTokens: vi.fn(async (model: string) => { state.model = model; return state.window }) }))
vi.mock('../lan-openai-slot', () => ({ sendsToALanBackend: () => state.local }))
vi.mock('../model-send-window', () => ({ sendWindowFor: () => state.settings.codexSendWindowTokens }))
vi.mock('../../stores/settingsStore', () => ({ useSettingsStore: { getState: () => ({ settings: state.settings }) } }))
vi.mock('../../stores/chatStore', () => ({ useChatStore: { getState: () => ({
  conversations: [
    { id: 'other', messages: [{ role: 'user', content: 'Another chat' }] },
    { id: 'current', messages: [
      { role: 'user', content: 'Prior user topic' },
      { role: 'assistant', content: 'Old reply' },
      { role: 'user', content: 'Stored task and attachment', displayContent: 'Current task' },
      { role: 'assistant', content: '' },
    ] },
  ],
}) } }))
import { skillBudgetForModel } from '../skill-model-budget'
beforeEach(() => { state.window = 1000000; state.local = false; state.settings.codexSendWindowTokens = 0 })
it('uses the chosen cloud model window without a 10K or 32K ceiling', async () => {
  expect(await skillBudgetForModel('openai::cloud')).toEqual({ local: false, tokens: 400000 })
  expect(state.model).toBe('openai::cloud')
  state.window = 128000
  expect((await skillBudgetForModel('openai::other')).tokens).toBe(51200)
})
it('honors explicit send budgets and distinguishes LAN endpoints', async () => {
  state.settings.codexSendWindowTokens = 24000
  expect((await skillBudgetForModel('openai::cloud')).tokens).toBe(12000)
  state.local = true
  expect(await skillBudgetForModel('openai::local')).toEqual({ local: true, tokens: 400000 })
})

it('uses the current conversation for skill lookup and favors the submitted request', async () => {
  const target = { conversationId: 'current', beforeId: 'reply' }
  const grouped = await skillBudgetForModel('openai::cloud', target)
  expect(grouped.query).toEqual({ current: 'Current task', previous: 'Prior user topic' })
  const explicit = await skillBudgetForModel('openai::cloud', { ...target, text: 'Expanded command' })
  expect(explicit.query).toEqual({ current: 'Expanded command', previous: 'Prior user topic' })
})
