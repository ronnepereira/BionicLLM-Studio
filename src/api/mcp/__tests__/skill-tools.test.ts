import { afterEach, expect, it } from 'vitest'
import { beginAgentRun, endAgentRun, runForCall } from '../../agent-context'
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
    const search = await registry.execute(SKILL_LOOKUP_TOOL, { query: 'Remotion' }, 0, runForCall(run, "search"))
    expect(JSON.parse(search).matches).toEqual([{ skillId: 'enabled', name: 'Remotion', description: 'Create videos' }])
    expect(search).not.toContain('RENDER-STEPS')
    const read = await registry.execute(SKILL_LOOKUP_TOOL, { skillId: "enabled" }, 0, runForCall(run, "read"))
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

it("lists the active catalog in pages with no instructions and no read budget", async () => {
  const entry = (index: number, enabled: boolean) => ({
    id: "skill-" + index, name: "Skill " + index, instructions: "private body " + index, enabled,
  })
  useSkillStore.setState({ skills: [...Array.from({ length: 35 }, (_, i) => entry(i, true)), entry(35, false)] })
  const registry = new ToolRegistry()
  registerSkillLookup(registry)
  const run = beginAgentRun({})
  try {
    prepareSkillLookup(run, 0, true)
    const first = await registry.execute(SKILL_LOOKUP_TOOL, {}, 0, runForCall(run, "list"))
    expect(JSON.parse(first)).toMatchObject({ total: 35, nextOffset: 32 })
    expect(JSON.parse(first).skills).toHaveLength(32)
    const second = await registry.execute(SKILL_LOOKUP_TOOL, { offset: 32 }, 0, runForCall(run, "next"))
    expect(JSON.parse(second)).toEqual({
      total: 35, nextOffset: null,
      skills: [32, 33, 34].map(i => ({ skillId: "skill-" + i, name: "Skill " + i })),
    })
    expect(first + second).not.toContain("private body")
  } finally {
    endAgentRun(run)
  }
  expect(await registry.execute(SKILL_LOOKUP_TOOL, {}, 0, runForCall(run, "closed"))).toMatch(/unavailable/i)
})

it('lists supporting files on load and reads one by path within the budget', async () => {
  useSkillStore.setState({ skills: [
    { id: 'pdf', name: 'PDF', instructions: 'Use forms.md', enabled: true, files: [{ path: 'forms.md', content: 'FORM-HELP' }] },
  ] })
  const registry = new ToolRegistry()
  registerSkillLookup(registry)
  const run = beginAgentRun({})
  try {
    prepareSkillLookup(run, 2000, false)
    const loaded = JSON.parse(await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'pdf' }, 0, run))
    expect(loaded.files).toEqual([{ path: 'forms.md', chars: 9 }])
    expect(JSON.stringify(loaded)).not.toContain('FORM-HELP')
    expect(JSON.parse(await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'pdf', file: 'forms.md' }, 0, run)).content).toBe('FORM-HELP')
    expect(await registry.execute(SKILL_LOOKUP_TOOL, { skillId: 'pdf', file: '../x' }, 0, run)).toContain('not found')
    expect(await registry.execute(SKILL_LOOKUP_TOOL, { file: 'forms.md' }, 0, run)).toContain('file needs skillId')
  } finally { endAgentRun(run) }
})
