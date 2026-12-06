import type { StudioSkill } from './skills'

export interface SkillQuery {
  current: string
  previous?: string
}

const MAX_MATCHES = 4
const EXACT_TITLE_SCORE = 100
const COMMON_WORDS = new Set(
  'about agora ajudar apenas arquivo como com crie criar das dos essa esse esta este fazer for from have help mais make model modelo para pelo por pode quero sobre skill skills habilidade habilidades that the this uma use usar voce what with your yes nao sim novo nova app guia guide template workflow'.split(' '),
)
const ALIASES: Record<string, string> = {
  animacao: 'animation', animacoes: 'animation', audio: 'audio',
  clima: 'weather', codigo: 'code', codigos: 'code', codificacao: 'code', dados: 'data',
  documento: 'document', documentos: 'document', edicao: 'editing',
  escrita: 'writing', financeiro: 'financial', financas: 'finance', imagem: 'image', imagens: 'image', images: 'image',
  pesquisa: 'research', pesquisar: 'research', planilha: 'spreadsheet',
  planilhas: 'spreadsheet', spreadsheets: 'spreadsheet', apresentacao: 'presentation',
  apresentacoes: 'presentation', presentations: 'presentation', revisao: 'review',
  revisar: 'review', revise: 'review', testes: 'test', tests: 'test',
  traducoes: 'translation', traducao: 'translation', traduzir: 'translation',
  videos: 'video', vendas: 'sales',
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function terms(text: string): Set<string> {
  return new Set(normalize(text).split(' ')
    .filter(word => (word.length >= 3 || word === 'ui' || word === 'ux') && !COMMON_WORDS.has(word))
    .map(word => Object.hasOwn(ALIASES, word) ? ALIASES[word] : word))
}

function overlap(query: ReadonlySet<string>, catalog: ReadonlySet<string>): number {
  let count = 0
  for (const term of catalog) if (query.has(term)) count++
  return count
}

function score(text: string, words: Set<string>, title: string, titleTerms: Set<string>, details: Set<string>): number {
  if (title && ` ${text} `.includes(` ${title} `)) return EXACT_TITLE_SCORE
  const titleHits = overlap(words, titleTerms)
  const detailHits = overlap(words, details)
  if (titleHits === 0 && detailHits < 2) return 0
  return titleHits * 5 + Math.min(4, detailHits)
}

/** Search the enabled catalog locally. Instruction bodies go into the prompt only after selection. */
export function selectSkillsForTurn(active: readonly StudioSkill[], query: SkillQuery): StudioSkill[] {
  const current = normalize(query.current.slice(0, 4000))
  // Follow-ups can carry the previous topic. A new standalone request only searches its own text.
  const followUp = /^(?:e (?:em|para|se)|(?:entao |then )?(?:continue|continua|continuar|prossiga|pode continuar|pode prosseguir|faca isso|faz isso|do it|go ahead|go on|keep going|agora (?:faca|faz|exporte|salve)|sim|yes))(?: |$)/.test(current)
  const previous = followUp ? normalize((query.previous ?? '').slice(0, 1600)) : ''
  const currentTerms = terms(current)
  const previousTerms = terms(previous)

  const matches = active.flatMap(skill => {
    const title = normalize(skill.name)
    const titleTerms = terms(title)
    // Older skills may have no description. The opening is indexed locally as a fallback.
    const details = terms(skill.description?.trim() || skill.instructions.slice(0, 650))
    const currentScore = score(current, currentTerms, title, titleTerms, details)
    const previousScore = score(previous, previousTerms, title, titleTerms, details)
    const rank = currentScore ? 100 + currentScore : previousScore
    return rank ? [{ skill, rank, named: currentScore === EXACT_TITLE_SCORE }] : []
  })
  matches.sort((a, b) => b.rank - a.rank)
  const named = matches.filter(match => match.named)
  return (named.length ? named : matches).slice(0, MAX_MATCHES).map(match => match.skill)
}
