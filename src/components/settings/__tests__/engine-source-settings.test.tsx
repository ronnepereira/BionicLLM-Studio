// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EngineSourceSettings } from '../EngineSourceSettings'
import { backendCall } from '../../../api/backend'
import { useComponentUpdateStore } from '../../../stores/componentUpdateStore'
import { useVoiceSessionStore } from '../../../stores/voiceSessionStore'
import { useSettingsStore } from '../../../stores/settingsStore'

vi.mock('../../../api/backend', () => ({ backendCall: vi.fn() }))

const cuda = { backend: 'cuda-13.5', label: 'CUDA 13.5', bytes: 630000000 }
const vulkan = { backend: 'vulkan', label: 'Vulkan', bytes: 40000000 }
const cpu = { backend: 'cpu', label: 'CPU', bytes: 20000000 }
const current = { tag: 'b9949', backend: cuda.backend, commit: 'abc', directory: 'engine' }
const newEngine = { ...current, tag: 'b12470', commit: 'def', directory: 'staged' }

beforeEach(() => {
  useComponentUpdateStore.setState(useComponentUpdateStore.getInitialState())
  useVoiceSessionStore.setState({ phase: 'idle' })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

function mockEngine(options = [cuda, vulkan, cpu], tag = newEngine.tag) {
  let installed = current
  let candidate = newEngine
  vi.mocked(backendCall).mockImplementation(async (command, args) => {
    if (command === 'engine_source_status') return { active: installed, bundledTag: 'b9949', bundledCommit: 'abc' }
    if (command === 'engine_package_catalog') return { tag, options }
    if (command === 'engine_package_download') {
      candidate = { ...newEngine, tag, backend: String(args?.backend) }
      return candidate
    }
    if (command === 'engine_source_activate') installed = candidate
    return null
  })
}

it('downloads and activates the package matching the installed acceleration in one click', async () => {
  mockEngine()
  render(<EngineSourceSettings />)
  fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }))
  const install = await screen.findByRole('button', { name: /Baixar e usar/ })
  expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe(cuda.backend)
  expect(screen.queryByText(/avançado/i)).toBeNull()
  fireEvent.click(install)
  await screen.findByText('O BU Engine está atualizado.')
  expect(backendCall).toHaveBeenCalledWith('engine_package_download', { tag: newEngine.tag, backend: cuda.backend })
  expect(backendCall).toHaveBeenCalledWith('engine_source_activate', { rollback: false })
})

it('switches acceleration even if the latest version is already installed', async () => {
  mockEngine([cuda, vulkan, cpu], current.tag)
  render(<EngineSourceSettings />)
  fireEvent.click(screen.getByRole('button', { name: 'Verificar atualizações' }))
  const install = await screen.findByRole<HTMLButtonElement>('button', { name: /Baixar e usar/ })
  const acceleration = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Escolher aceleração' })
  expect(install.disabled).toBe(true)
  expect(acceleration.value).toBe(cuda.backend)
  expect(screen.getByRole('option', { name: 'CPU' })).toBeTruthy()
  fireEvent.change(acceleration, { target: { value: vulkan.backend } })
  fireEvent.click(install)
  await screen.findByText(/Versão instalada: b9949 · VULKAN/)
  expect(backendCall).toHaveBeenCalledWith('engine_package_download', { tag: current.tag, backend: vulkan.backend })
  expect(install.disabled).toBe(true)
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

it('restores the saved engine and excludes the replaced version from automatic installation', async () => {
  let installed = newEngine
  vi.mocked(backendCall).mockImplementation(async (command) => {
    if (command === 'engine_source_status') return {
      active: installed, rollback: installed === newEngine ? current : null, bundledTag: current.tag,
    }
    if (command === 'engine_source_activate') installed = current
    return null
  })
  render(<EngineSourceSettings />)
  fireEvent.click(await screen.findByRole('button', { name: /Voltar para o motor original do app · b9949/ }))
  await screen.findByText(/Versão instalada: b9949/)
  expect(backendCall).toHaveBeenCalledWith('engine_source_activate', { rollback: true })
  expect(useSettingsStore.getState().settings.engineSkippedUpdateTag).toBe(newEngine.tag)
})
