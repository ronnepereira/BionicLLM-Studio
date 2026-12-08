export const CHAT_QUESTION_PROMPT = [
  'When you need a meaningful decision or missing detail from the user before continuing, end your turn and wait.',
  'Interactive clarification: if the user explicitly asks you to ask with clickable options, or their decision is required, finish the turn with the fenced block below. A plain question, Markdown list or table will not open the card. Use the user’s language and put the block outside reasoning tags and other code blocks.',
  'Offer up to four distinct, concise answers if useful, or an empty options array for an open question. The app also offers a free-text field.',
  'Continue the original task when the user replies. Use this format for clarification, never for app permissions or tool approvals.',
  '```studio-question',
  '{"question":"Which output format should I use?","options":["Markdown","PDF"]}',
  '```',
].join('\n')

export interface ChatQuestion {
  question: string
  options: string[]
}

export function parseChatQuestionJson(json: string): ChatQuestion | undefined {
  if (json.length > 4_096) return
  try {
    const value: unknown = JSON.parse(json)
    if (!value || typeof value !== 'object' || !('question' in value)) return
    const { question } = value
    const options = 'options' in value ? value.options : []
    if (typeof question !== 'string' || !question.trim() || question.length > 500) return
    if (!Array.isArray(options) || options.length > 4) return
    if (options.some(option => typeof option !== 'string' || !option.trim() || option.length > 160)) return
    return { question: question.trim(), options: [...new Set<string>(options.map(option => option.trim()))] }
  } catch {
    return undefined
  }
}

export function parseChatQuestion(text: string): ChatQuestion | undefined {
  const content = text.trim()
  // Scan whole fences so examples inside longer code blocks cannot open a card.
  const fences = /^[ ]{0,3}(`{3,}|~{3,})([^\r\n]*)/gm
  let opening: RegExpExecArray | null = null
  for (const line of content.matchAll(fences)) {
    if (!opening) {
      opening = line
    } else if (line[1][0] === opening[1][0] && line[1].length >= opening[1].length && !line[2].trim()) {
      if (line.index + line[0].length === content.length && opening[2].trim().toLowerCase() === 'studio-question') {
        return parseChatQuestionJson(content.slice(opening.index + opening[0].length, line.index).trim())
      }
      opening = null
    }
  }
}

interface QuestionMessage {
  id: string
  role: string
  content: string
  hidden?: boolean
  agentBlocks?: { phase: string; content: string }[]
}

export function pendingChatQuestion(messages: readonly QuestionMessage[] | undefined) {
  const last = messages?.findLast(message => !message.hidden && message.role !== 'system')
  if (last?.role !== 'assistant') return
  const finalAnswer = last.agentBlocks?.findLast(block => block.phase === 'answer' && block.content.trim())
  // The same assistant bubble may contain earlier commentary and tool results.
  // Only a closed question block at the end of the answer can pause the queue.
  const question = parseChatQuestion(finalAnswer?.content ?? last.content)
  return question ? { ...question, id: last.id } : undefined
}
