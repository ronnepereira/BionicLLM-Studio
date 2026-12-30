import { expect, it } from 'vitest'
import { cleanSkillFiles } from '../skills'

it('mantém só arquivos de texto com caminho relativo seguro', () => {
  const files = cleanSkillFiles([
    { path: 'references/a.md', content: 'ok' }, { path: '../fora.md', content: 'x' }, { path: '/abs.md', content: 'x' },
    { path: 'a\\b.md', content: 'x' }, { path: 'nulo.md', content: 'a\0b' }, { path: 'references/a.md', content: 'repetido' },
    { path: 'grande.md', content: 'x'.repeat(60_001) }, { path: 3, content: 'x' }, null,
  ])
  expect(files).toEqual([{ path: 'references/a.md', content: 'ok' }])
  expect(cleanSkillFiles('lixo')).toEqual([])
  expect(cleanSkillFiles(Array.from({ length: 20 }, (_, i) => ({ path: `f${i}.md`, content: 'x' })))).toHaveLength(12)
})
