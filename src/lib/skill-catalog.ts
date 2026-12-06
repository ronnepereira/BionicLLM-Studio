import { v4 as uuid } from 'uuid'
import { useChatStore } from '../stores/chatStore'
import { useSkillStore } from '../stores/skillStore'

export function isEnabledSkillCatalogRequest(message: string): boolean {
  const text = message.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .trim().replace(/[?!.]+$/g, '').trim().replace(/\s+/g, ' ')
  if (text === '/skills') return true

  const portuguese = text.replace(/^por favor,? /, '')
    .replace(/ (?:agora|hoje|no app|no studio|no bionicllm studio|no momento)$/, '')
  const request = portuguese.replace(/^(?:pode |poderia )?(?:liste|listar|mostre|mostrar|me diga|me mostre) (?:as )?/, '')
    .replace(/^quais (?:sao )?(?:as )?/, '')
  if (/^(?:habilidades|skills) (?:(?:estao|eu tenho|tenho) )?(?:ativas|ativadas|habilitadas)$/.test(request)) return true

  return /^(?:(?:which|what) skills (?:are|do i have) (?:enabled|active)|(?:please )?(?:list|show)(?: me)? (?:my |the )?(?:enabled|active) skills)(?: (?:right now|in the app))?$/.test(text)
}

export async function postEnabledSkillCatalog(conversationId: string, request: string, english: boolean): Promise<void> {
  if (!useSkillStore.persist.hasHydrated()) await useSkillStore.persist.rehydrate()
  const names = useSkillStore.getState().skills.filter(skill => skill.enabled).map(skill => skill.name)
  const heading = english ? 'Enabled skills in BionicLLM Studio' : 'Habilidades ativadas no BionicLLM Studio'
  const lines = names.map((name, index) => (index + 1) + '. ' + name)
  const store = useChatStore.getState()
  // Catalog snapshots stay visible in the transcript and out of later model requests.
  store.addMessage(conversationId, { id: uuid(), role: 'system', notice: 'info', content: request, timestamp: Date.now() })
  store.addMessage(conversationId, {
    id: uuid(), role: 'system', notice: 'info',
    content: [heading + ' (' + names.length + ')', ...lines].join('\n'),
    timestamp: Date.now(),
  })
}
