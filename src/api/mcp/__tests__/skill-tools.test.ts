import { afterEach, expect, it } from 'vitest'
import { beginAgentRun, endAgentRun } from '../../agent-context'
import { useSkillStore } from '../../../stores/skillStore'
import { includeSkillLookup, prepareSkillLookup, registerSkillLookup, SKILL_LOOKUP_TOOL } from '../skill-tools'
import { ToolRegistry } from '../tool-registry'

afterEach(() => useSkillStore.setState({ skills: [] }))

it('searches only enabled skills and loads one body when requested by ID', async () => {
  useSkillStore.setState({ skills: [
    { id: 'enabled', name: 'Remotion', description: 'Create videos', instructions: 'RENDER-STEPS', enabled: true },
    { id: 'disabled', name: 'Remotion Draft', description: 'Create videos', instructions: 'DISABLED-STEPS', enabled: false },
  ] })
  const registry = new ToolRegistry()
  registerSkillLookup(registry)
  const run = beginAgentRun({})
  try {
    prepareSkillLookup(run, 500, false)
    const search = await registry.execute(SKILL_LOOKUP_TOOL, { query: 'Remotion' }, 0, run)
    expect(JSON.parse(search).matches).toEqual([{ skillId: 'enabled', name: 'Remotion', description: 'Create videos' }])
    expect(search).not.toContain('RENDER-STEPS')
    const read = await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'enabled' }, 0, run)
    expect(JSON.parse(read).instructions).toBe('RENDER-STEPS')
    expect(await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'enabled' }, 0, run)).not.toContain('RENDER-STEPS')
    expect(await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'disabled' }, 0, run)).not.toContain('DISABLED-STEPS')
    useSkillStore.getState().setEnabled('enabled', false)
    expect(JSON.parse(await registry.execute(SKILL_LOOKUP_TOOL, { query: 'Remotion' }, 0, run)).matches).toEqual([])
  } finally { endAgentRun(run) }
})

it('keeps the lookup available only on opted-in runs and bounds the skill text', async () => {
  const registry = new ToolRegistry()
  registerSkillLookup(registry)
  const lookup = registry.getToolByName(SKILL_LOOKUP_TOOL)
  expect(includeSkillLookup([], lookup)).toEqual([lookup])
  expect(includeSkillLookup(includeSkillLookup([], lookup), undefined)).toEqual([])
  useSkillStore.setState({ skills: [
    { id: 'video', name: 'Remotion', instructions: 'Create video. '.repeat(100), enabled: true },
  ] })
  const run = beginAgentRun({})
  try {
    expect(await registry.execute(SKILL_LOOKUP_TOOL, { query: 'Remotion' }, 0, run)).toMatch(/unavailable/i)
    prepareSkillLookup(run, 100, false)
    const read = JSON.parse(await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'video' }, 0, run))
    expect(read.message).toMatch(/does not fit/i)
    expect(read.instructions).toBeUndefined()
  } finally { endAgentRun(run) }
})
