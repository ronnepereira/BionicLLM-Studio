/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest'
import { backendCall } from '../../api/backend'
import { availableEngine, pollComponentUpdates, useComponentUpdateStore } from '../componentUpdateStore'
import { useSettingsStore } from '../settingsStore'
import { useVoiceSessionStore } from '../voiceSessionStore'
import { useUpdateStore } from '../updateStore'

vi.mock('../../api/backend', async importOriginal => ({
  ...await importOriginal<typeof import('../../api/backend')>(),
  backendCall: vi.fn(),
  isTauri: () => true,
}))

it('reports only newer engine packages', () => {
  const installed = { active: null, bundledTag: 'b9999', bundledCommit: 'sha' }
  const catalog = { tag: 'b10222', options: [] }
  expect(availableEngine(installed, catalog)).toBe(catalog)
  expect(availableEngine(installed, { ...catalog, tag: 'b8000' })).toBeNull()
})

it('only schedules automatic app installation after opting in and waiting for idle', async () => {
  vi.useFakeTimers()
  try {
    await useSettingsStore.persist.rehydrate()
    vi.mocked(backendCall).mockResolvedValue({ version: '1.0.0' })
    const download = vi.fn(async () => { useUpdateStore.setState({ downloadStatus: 'downloaded' }) })
    const install = vi.fn(async () => {})
    useUpdateStore.setState({
      updateAvailable: true, latestVersion: '4.0.8', dismissed: null, downloadStatus: 'idle',
      downloadUpdate: download, installAndRestart: install,
    })
    await pollComponentUpdates()
    expect(download).not.toHaveBeenCalled()

    useSettingsStore.getState().updateSettings({ appAutoInstall: true })
    useVoiceSessionStore.setState({ phase: 'live' })
    await pollComponentUpdates()
    expect(download).not.toHaveBeenCalled()
    useVoiceSessionStore.setState({ phase: 'idle' })
    await pollComponentUpdates()
    expect(download).toHaveBeenCalledOnce()
    await pollComponentUpdates()
    expect(useComponentUpdateStore.getState().appInstallAt).toBeGreaterThan(Date.now())
    expect(install).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + 31_000)
    useSettingsStore.getState().updateSettings({ appAutoInstall: false })
    await pollComponentUpdates()
    expect(install).not.toHaveBeenCalled()
    useSettingsStore.getState().updateSettings({ appAutoInstall: true })
    await pollComponentUpdates()
    vi.setSystemTime(Date.now() + 31_000)
    await pollComponentUpdates()
    expect(install).toHaveBeenCalledOnce()

    useUpdateStore.setState({ updateAvailable: false })
    useComponentUpdateStore.setState({ manualEnginePending: true })
    await pollComponentUpdates()
    expect(backendCall).toHaveBeenCalledWith('engine_source_activate', { rollback: false })
    expect(useComponentUpdateStore.getState().manualEnginePending).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})
