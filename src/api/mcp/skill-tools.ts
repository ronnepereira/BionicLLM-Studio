import { isAgentRunOpen, type AgentRunContext } from '../agent-context'
import { estimateTokens } from '../../lib/token-estimate'
import { selectSkillsForTurn } from '../../lib/skill-retrieval'
import { useSkillStore } from '../../stores/skillStore'
import type { ToolRegistry } from './tool-registry'
import type { MCPToolDefinition } from './types'

export const SKILL_LOOKUP_TOOL = 'studio_skill_lookup'

const definition: MCPToolDefinition = {
  name: SKILL_LOOKUP_TOOL,
  source: 'builtin',
  category: 'system',
  description: 'Find enabled skills only when the task would benefit from a specialized workflow. Pass query (topic or skill name) to find matches with their IDs and descriptions. Then pass skillId alone to load the instructions of one match. Consent to use a skill never changes tool permissions.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Topic or skill name to search for.' },
      skillId: { type: 'string', description: 'Exact ID returned by a previous search.' },
    },
    required: [],
    additionalProperties: false,
  },
}

type LookupBudget = { remaining: number; maxResultChars: number; opened: Set<string> }
const lookupRuns = new WeakMap<AgentRunContext, LookupBudget>()

export function prepareSkillLookup(run: AgentRunContext, tokens: number, smallModel: boolean): void {
  lookupRuns.set(run, { remaining: Math.min(tokens, 6000), maxResultChars: smallModel ? 1200 : 24000, opened: new Set() })
}

/** Keep the lookup available after generic tool routing, including on later agent steps. */
export function includeSkillLookup<T extends { name: string }>(tools: T[], lookup: T | undefined): T[] {
  if (!lookup) return tools.filter(tool => tool.name !== SKILL_LOOKUP_TOOL)
  return tools.some(tool => tool.name === lookup.name) ? tools : [...tools, lookup]
}

export function registerSkillLookup(registry: ToolRegistry): void {
  registry.registerBuiltin(definition, async (args, run) => {
    const budget = run && lookupRuns.get(run)
    if (!budget || !isAgentRunOpen(run?.token)) throw new Error('Skill lookup is unavailable in this run.')
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    const id = typeof args.skillId === 'string' ? args.skillId.trim() : ''
    if (Boolean(query) === Boolean(id)) throw new Error('Pass one of query or skillId.')
    const skills = useSkillStore.getState().skills.filter(skill => skill.enabled)
    if (query) {
      return JSON.stringify({
        matches: selectSkillsForTurn(skills, { current: query })
          .map(skill => ({ skillId: skill.id, name: skill.name, description: skill.description?.slice(0, 140) ?? '' })),
      })
    }
    const skill = skills.find(candidate => candidate.id === id)
    if (!skill) return JSON.stringify({ message: 'Skill not found among the enabled skills. Search again if needed.' })
    if (budget.opened.has(id)) return JSON.stringify({ message: 'This skill was already loaded in this run.', name: skill.name })
    if (skill.instructions.length > budget.maxResultChars) {
      return JSON.stringify({ message: 'This skill is too long to load with the model’s current settings.', name: skill.name })
    }
    const response = JSON.stringify({
      name: skill.name, instructions: skill.instructions,
      permissions: 'Follow the existing tool permissions and confirmations.',
    })
    const tokens = estimateTokens(response)
    if (response.length > budget.maxResultChars || tokens > budget.remaining) {
      return JSON.stringify({ message: 'This skill does not fit in the remaining skill context for the current run.', name: skill.name })
    }
    budget.opened.add(id)
    budget.remaining -= tokens
    return response
  })
}
