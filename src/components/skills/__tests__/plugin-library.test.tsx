// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  market: {
    name: 'oficial',
    plugins: [
      { name: 'code-review', description: 'Revisa código', author: { name: 'Anthropic' }, category: 'development', source: './plugins/code-review' },
      { name: 'figma', description: 'Design', category: 'design', source: { source: 'url', url: 'https://github.com/figma/mcp.git', sha: 'abc' } },
      { name: 'gitlab-only', description: 'Fora do GitHub', source: { source: 'url', url: 'https://gitlab.com/a/b.git' } },
    ],
  },
  tree: ['plugins/code-review/skills/rev/SKILL.md', 'plugins/code-review/commands/x.md'].map(path => ({ path, type: 'blob' })),
}))
vi.mock('../../../api/plugin-github', () => ({
  githubJson: vi.fn(async () => h.market),
  githubTree: vi.fn(async () => h.tree),
  githubFile: vi.fn(async (_src: unknown, path: string) => path.includes('/commands/') ? 'Revise $ARGUMENTS' : '---\nname: revisar\ndescription: Revisa\n---\nPasso a passo'),
}))
vi.mock('../../../api/mcp/external-session', () => ({ connectExternalServer: vi.fn(), disconnectExternalServer: vi.fn() }))
vi.mock('../../../api/backend', async importOriginal => ({ ...(await importOriginal<object>()), openExternal: vi.fn() }))

import { PluginLibrary } from '../PluginLibrary'
import { usePluginLibraryStore } from '../../../stores/pluginLibraryStore'
import { useSkillStore } from '../../../stores/skillStore'

beforeEach(() => {
  usePluginLibraryStore.setState({ installed: [], catalogs: {} })
  useSkillStore.setState({ skills: [] })
})
afterEach(cleanup)

describe('PluginLibrary', () => {
  it('lista os plugins dos marketplaces como cartões', async () => {
    render(<PluginLibrary query="" />)
    await waitFor(() => expect(screen.getAllByTestId('plugin-card').length).toBeGreaterThanOrEqual(3))
    expect(screen.getAllByText('code-review').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Indisponível').length).toBeGreaterThan(0)
  })

  it('a busca filtra pelo nome', async () => {
    const { rerender } = render(<PluginLibrary query="" />)
    await waitFor(() => expect(screen.getAllByTestId('plugin-card').length).toBeGreaterThan(0))
    rerender(<PluginLibrary query="figma" />)
    await waitFor(() => expect(screen.getAllByTestId('plugin-card').every(card => /figma/.test(card.textContent ?? ''))).toBe(true))
  })

  it('instala com um clique, mostra em Instalados e remove', async () => {
    render(<PluginLibrary query="review" />)
    await waitFor(() => expect(screen.getAllByTestId('plugin-card').length).toBeGreaterThan(0))
    fireEvent.click(screen.getAllByRole('button', { name: 'Abrir code-review' })[0])
    const install = await screen.findByRole('button', { name: /^Instalar$/ })
    await waitFor(() => expect((install as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByText(/Comandos \/ \(1\)/)).toBeTruthy()
    fireEvent.click(install)
    await screen.findByText(/code-review instalado: 1 skill e 1 comando \//)
    expect(useSkillStore.getState().skills).toHaveLength(1)
    expect(useSkillStore.getState().skills[0].enabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Concluir' }))

    fireEvent.click(screen.getByRole('button', { name: /Instalados · 1/ }))
    expect(screen.getAllByTestId('installed-plugin-card')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Abrir code-review' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remover' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar remoção' }))
    await waitFor(() => expect(usePluginLibraryStore.getState().installed).toHaveLength(0))
    expect(useSkillStore.getState().skills).toHaveLength(0)
  })
})
