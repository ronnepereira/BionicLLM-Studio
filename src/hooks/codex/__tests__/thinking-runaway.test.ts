/**
 * Run: npx vitest run src/hooks/codex/__tests__/thinking-runaway.test.ts
 */
import { describe, it, expect } from 'vitest'
import { createRunawayGuard } from '../thinking-runaway'

const paragraph = 'I should check the file again and then check the file once more to be sure about the result of the check. '

describe('Denkstrom-Wächter', () => {
  it('lässt normales Denken durch, auch langes', () => {
    const guard = createRunawayGuard()
    let text = ''
    for (let i = 0; i < 400; i++) {
      text += `Step ${i}: look at module ${i * 7} and compare its exports with ${i * 13} before deciding. `
      expect(guard.check(text)).toBe(false)
    }
  })

  it('schlägt an, wenn sich ein Absatz im Kreis wiederholt', () => {
    const guard = createRunawayGuard()
    let text = 'Let me think about the task. '
    let tripped = false
    for (let i = 0; i < 200 && !tripped; i++) {
      text += paragraph
      tripped = guard.check(text)
    }
    expect(tripped).toBe(true)
    expect(text.length).toBeLessThan(20_000)
  })

  it('schlägt bei absurder Länge an, auch ohne Wiederholung', () => {
    const guard = createRunawayGuard({ maxChars: 5_000 })
    let text = ''
    let tripped = false
    for (let i = 0; i < 2_000 && !tripped; i++) {
      text += `unique thought number ${i} about topic ${i * 31}. `
      tripped = guard.check(text)
    }
    expect(tripped).toBe(true)
  })

  it('bleibt angeschlagen und rechnet nicht bei jedem Zeichen', () => {
    const guard = createRunawayGuard({ maxChars: 100 })
    expect(guard.check('x'.repeat(2_000))).toBe(true)
    expect(guard.check('short')).toBe(true)
  })
})
