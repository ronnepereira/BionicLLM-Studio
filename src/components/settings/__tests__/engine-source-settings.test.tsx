// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EngineSourceSettings } from '../EngineSourceSettings'
import { backendCall } from '../../../api/backend'
import { useComponentUpdateStore } from '../../../stores/componentUpdateStore'
import { useVoiceSessionStore } from '../../../stores/voiceSessionStore'

vi.mock('../../../api/backend', () => ({ backendCall: vi.fn() }))

const cuda = { backend: 'cuda-13.5', label: 'CUDA 13.5', bytes: 630000000 }
const vulkan = { backend: 'vulkan', label: 'Vulkan', bytes: 40000000 }
const current = { tag: 'b9949', backend: cuda.backend, commit: 'abc', directory: 'engine' }
const newEngine = { ...current, tag: 'b12470', commit: 'def', directory: 'staged' }

beforeEach(() => {
  useComponentUpdateStore.setState(useComponentUpdateStore.getInitialState())
  useVoiceSessionStore.setState({ phase: 'idle' })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

function mockEngine(options = [cuda, vulkan]) {
  let installed = current
  vi.mocked(backendCall).mockImplementation(async (command) => {
    if (command === 'engine_source_status') return { active: installed, bundledTag: 'b9949', bundledCommit: 'abc' }
    if (command === 'engine_package_catalog') return { tag: newEngine.tag, options }
    if (command === 'engine_package_download') return newEngine
    if (command === 'engine_source_activate') installed = newEngine
    return null
  })
}

it('downloads and activates the package matching the installed acceleration in one click', async () => {
  mockEngine()
  render(<EngineSourceSettings />)
  fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }))
  const install = await screen.findByRole('button', { name: /Baixar e usar/ })
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByText(/avançado/i)).toBeNull()
  fireEvent.click(install)
  await screen.findByText('O BU Engine está atualizado.')
  expect(backendCall).toHaveBeenCalledWith('engine_package_download', { tag: newEngine.tag, backend: cuda.backend })
  expect(backendCall).toHaveBeenCalledWith('engine_source_activate', { rollback: false })
})

it('asks which package to use when current acceleration is unavailable and waits for active work', async () => {
  mockEngine([vulkan])
  useVoiceSessionStore.setState({ phase: 'live' })
  render(<EngineSourceSettings />)
  fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }))
  const install = await screen.findByRole<HTMLButtonElement>('button', { name: /Baixar e usar/ })
  expect(install.disabled).toBe(true)
  fireEvent.change(screen.getByRole('combobox', { name: 'Escolher aceleração' }), { target: { value: vulkan.backend } })
  fireEvent.click(install)
  await screen.findByText(/será ativada quando as tarefas terminarem/)
  await waitFor(() => expect(backendCall).toHaveBeenCalledWith('engine_package_download', { tag: newEngine.tag, backend: vulkan.backend }))
  expect(vi.mocked(backendCall).mock.calls.some(([command]) => command === 'engine_source_activate')).toBe(false)
})
