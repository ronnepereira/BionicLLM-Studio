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

type SkillNoticeTarget = { conversationId: string; beforeId: string }

/** Resolve independently for each request/model, including groups and delegates. */
export async function skillBudgetForModel(model: string, target?: SkillNoticeTarget): Promise<SkillPromptBudget> {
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
  if (local && target) {
    budget.onOmitted = (names) => {
      useChatStore.getState().insertMessageBefore(target.conversationId, target.beforeId, {
        id: uuid(), role: 'system', notice: 'warn', timestamp: Date.now(),
        content: localizeUiText(settings.language,
          'Skills left out of this reply because they exceed the model’s context budget: {skills}',
          { skills: names.join(', ') }),
      })
    }
  }
  return budget
}
