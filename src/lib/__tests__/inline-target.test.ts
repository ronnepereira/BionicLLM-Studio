import { describe, expect, it } from 'vitest'
import { inlineTarget } from '../inline-target'

describe('inlineTarget', () => {
  it('recognises web addresses, with or without a scheme for localhost', () => {
    expect(inlineTarget('http://localhost:9876')).toEqual({ kind: 'url', url: 'http://localhost:9876' })
    expect(inlineTarget('localhost:3000/app')).toEqual({ kind: 'url', url: 'http://localhost:3000/app' })
    expect(inlineTarget('https://exemplo.com/a?b=1')).toEqual({ kind: 'url', url: 'https://exemplo.com/a?b=1' })
  })
  it('recognises Windows paths, with spaces inside', () => {
    expect(inlineTarget('C:\\Meus Projetos\\app\\saida.png')).toEqual({ kind: 'path', path: 'C:\\Meus Projetos\\app\\saida.png' })
    expect(inlineTarget('C:\\pasta\\')).toEqual({ kind: 'path', path: 'C:\\pasta' })
    expect(inlineTarget('\\\\servidor\\pasta')).toEqual({ kind: 'path', path: '\\\\servidor\\pasta' })
  })
  it('leaves code alone', () => {
    for (const s of ['npm run dev', 'const a = 1', 'src/app.ts', 'javascript:alert(1)', 'file:///C:/x', '']) expect(inlineTarget(s)).toBeNull()
  })
})
