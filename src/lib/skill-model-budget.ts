import { getChatWindowTokens } from './context-compaction'
import { getProviderIdFromModel } from '../api/providers/model-name'
import { sendsToALanBackend } from './lan-openai-slot'
import { effectiveSendWindow, isPaidProvider } from './send-window'
import { sendWindowFor } from './model-send-window'
import { useSettingsStore } from '../stores/settingsStore'
import { useChatStore } from '../stores/chatStore'
import { v4 as uuid } from 'uuid'
import { localizeUiText } from './ui-copy'
import type { SkillPromptBudget } from './skills'

type SkillTurn = { conversationId: string; beforeId: string; text?: string }

/** Resolve independently for each request/model, including groups and delegates. */
export async function skillBudgetForModel(model: string, turn?: SkillTurn): Promise<SkillPromptBudget> {
  const settings = useSettingsStore.getState().settings
  const providerId = getProviderIdFromModel(model)
  const localBackend = sendsToALanBackend(providerId, model)
  const local = !isPaidProvider(providerId, localBackend)
  const window = await getChatWindowTokens(model)
  const input = effectiveSendWindow({ providerId, modelWindow: window,
    sendWindowTokens: sendWindowFor(settings, model), localBackend,
    capEnabled: settings.contextDecay, smallModelMode: settings.smallModelMode })
  // Half the input remains for conversation, RAG, tools and other system sections.
  // The send-window resolver already reserves output/protocol capacity.
  const budget: SkillPromptBudget = { local, tokens: Math.floor(input * .5) }
  if (turn) {
    const conversation = useChatStore.getState().conversations.find(item => item.id === turn.conversationId)
    const recent: string[] = []
    for (const message of (conversation?.messages ?? []).slice(-12).reverse()) {
      if (message.role !== 'user') continue
      recent.push(message.displayContent ?? message.content)
      if (recent.length === 2) break
    }
    budget.query = { current: turn.text ?? recent[0] ?? '', previous: recent[1] }
    budget.onOmitted = (names) => {
      useChatStore.getState().insertMessageBefore(turn.conversationId, turn.beforeId, {
        id: uuid(), role: 'system', notice: 'warn', timestamp: Date.now(),
        content: localizeUiText(settings.language,
          'Skills left out of this reply because they exceed the model’s context budget: {v1}',
          { v1: names.join(', ') }),
      })
    }
  }
  return budget
}
