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
  description: "Browse enabled skills with no arguments or an offset, search by topic with query, or load the instructions of one skill with skillId. A loaded skill may list supporting files; read one with skillId plus file. Listing and searching return metadata only. Load instructions only when useful to the task. Tool permissions still apply.",
  inputSchema: {
    type: 'object',
    properties: {
      offset: { type: "integer", minimum: 0, description: "Catalog page offset. Use nextOffset from the previous list result." },
      query: { type: 'string', description: 'Topic or skill name to search for.' },
      skillId: { type: 'string', description: 'Exact ID returned by a previous search.' },
      file: { type: 'string', description: 'With skillId: path of a supporting file listed when the skill was loaded.' },
    },
    required: [],
    additionalProperties: false,
  },
}

export function prepareSkillLookup(run: AgentRunContext, tokens: number, smallModel: boolean): void {
  run.skillLookup = { remaining: Math.min(tokens, 6000), maxResultChars: smallModel ? 1200 : 24000, opened: new Set() }
}

/** Keep the lookup available after generic tool routing, including on later agent steps. */
export function includeSkillLookup<T extends { name: string }>(tools: T[], lookup: T | undefined): T[] {
  if (!lookup) return tools.filter(tool => tool.name !== SKILL_LOOKUP_TOOL)
  return tools.some(tool => tool.name === lookup.name) ? tools : [...tools, lookup]
}

export function registerSkillLookup(registry: ToolRegistry): void {
  registry.registerBuiltin(definition, async (args, run) => {
    const budget = run?.skillLookup
    if (!budget || !isAgentRunOpen(run?.token)) throw new Error('Skill lookup is unavailable in this run.')
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    const id = typeof args.skillId === 'string' ? args.skillId.trim() : ''
    const skills = useSkillStore.getState().skills.filter(skill => skill.enabled)
    const file = typeof args.file === 'string' ? args.file.trim() : ''
    if (file && (!id || query || args.offset !== undefined)) throw new Error('file needs skillId and nothing else.')
    if ((query && id) || (args.offset !== undefined && (query || id))) {
      throw new Error("Use only one of query, skillId, or offset.")
    }
    if (!query && !id) {
      const offset = args.offset ?? 0
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
        throw new Error("Offset must be a non-negative integer.")
      }
      const page = skills.slice(offset, offset + 32)
      const nextOffset = offset + page.length
      return JSON.stringify({
        total: skills.length,
        skills: page.map(skill => ({ skillId: skill.id, name: skill.name })),
        nextOffset: nextOffset < skills.length ? nextOffset : null,
      })
    }
    if (query) {
      return JSON.stringify({
        matches: selectSkillsForTurn(skills, { current: query })
          .map(skill => ({ skillId: skill.id, name: skill.name, description: skill.description?.slice(0, 140) ?? '' })),
      })
    }
    const skill = skills.find(candidate => candidate.id === id)
    if (!skill) return JSON.stringify({ message: 'Skill not found among the enabled skills. Search again if needed.' })
    if (file) {
      const found = skill.files?.find(item => item.path === file)
      if (!found) return JSON.stringify({ message: 'Supporting file not found. Use a path listed when the skill was loaded.', files: skill.files?.map(item => item.path) ?? [] })
      const reply = JSON.stringify({ skill: skill.name, file: found.path, content: found.content })
      const cost = estimateTokens(reply)
      if (reply.length > budget.maxResultChars || cost > budget.remaining) {
        return JSON.stringify({ message: 'This file does not fit in the remaining skill context for the current run.', file: found.path })
      }
      budget.remaining -= cost
      return reply
    }
    if (budget.opened.has(id)) return JSON.stringify({ message: 'This skill was already loaded in this run.', name: skill.name })
    if (skill.instructions.length > budget.maxResultChars) {
      return JSON.stringify({ message: 'This skill is too long to load with the model’s current settings.', name: skill.name })
    }
    const response = JSON.stringify({
      name: skill.name, instructions: skill.instructions,
      ...(skill.files?.length ? { files: skill.files.map(item => ({ path: item.path, chars: item.content.length })) } : {}),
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
