/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChatBackground } from '../ChatBackground'
import { useSettingsStore } from '../../../stores/settingsStore'

const play = vi.fn(() => Promise.resolve())
const pause = vi.fn()
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause)
  useSettingsStore.getState().updateSettings({ chatBackground: { kind: 'video', source: 'https://example.com/background.webm', name: '', dim: 75, paused: false } })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); play.mockClear(); pause.mockClear() })

it('starts muted and gives the user a persistent pause control', async () => {
  const { container } = render(<ChatBackground shown />)
  await waitFor(() => expect(play).toHaveBeenCalled())
  expect(container.querySelector('video')?.muted).toBe(true)
  expect(container.querySelector('video')?.loop).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Pausar fundo' }))
  expect(useSettingsStore.getState().settings.chatBackground?.paused).toBe(true)
  expect(pause).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Reproduzir fundo' }))
  expect(useSettingsStore.getState().settings.chatBackground?.paused).toBe(false)
})

it('keeps the same video playing when switching away from the chat with reduced motion enabled', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const { container, rerender } = render(<ChatBackground shown />)
  await waitFor(() => expect(play).toHaveBeenCalled())
  const video = container.querySelector('video')
  rerender(<ChatBackground shown={false} />)
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<ChatBackground shown />)
  expect(container.querySelector('video')).toBe(video)
  expect(pause).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Pausar fundo' })).toBeTruthy()
})

it('recovers playback when the window returns and respects manual pause', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  render(<ChatBackground shown />)
  await waitFor(() => expect(play).toHaveBeenCalled())
  play.mockClear()
  hidden.mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  expect(pause).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
  hidden.mockReturnValue(false)
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(play).toHaveBeenCalledOnce())

  fireEvent.click(screen.getByRole('button', { name: 'Pausar fundo' }))
  play.mockClear()
  fireEvent(window, new Event('focus'))
  expect(play).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Reproduzir fundo' })).toBeTruthy()
})
