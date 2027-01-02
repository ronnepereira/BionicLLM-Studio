import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readWindowMs, startPresence, TYPING_RENEW_MS } from '../naturalness'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('desligado não envia nenhum sinal', () => {
  const send = vi.fn(async () => {})
  startPresence(send, 'off')()
  vi.advanceTimersByTime(60_000)
  expect(send).not.toHaveBeenCalled()
  expect(readWindowMs('off')).toBe(0)
})
it('marca como lida na hora e só depois começa a digitar, renovando até parar', () => {
  const send = vi.fn(async () => {})
  const stop = startPresence(send, 'standard', () => 0)
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenLastCalledWith('read')
  vi.advanceTimersByTime(799)
  expect(send).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenLastCalledWith('typing')
  vi.advanceTimersByTime(TYPING_RENEW_MS * 2)
  expect(send).toHaveBeenCalledTimes(4)
  stop()
  vi.advanceTimersByTime(60_000)
  expect(send).toHaveBeenCalledTimes(4)
})
it('falhas do indicador não derrubam o atendimento e o modo máximo lê por mais tempo', () => {
  const send = vi.fn(async () => { throw new Error('falhou') })
  const stop = startPresence(send, 'max', () => 0.5)
  expect(() => vi.advanceTimersByTime(20_000)).not.toThrow()
  stop()
  expect(readWindowMs('max', () => 0.5)).toBeGreaterThan(readWindowMs('standard', () => 0.5))
})
it('um indicador que lança de forma síncrona ou devolve nada também é ignorado', () => {
  const send = vi.fn(() => { throw new Error('sync') }) as never
  const stop = startPresence(send, 'standard', () => 0)
  expect(() => vi.advanceTimersByTime(5_000)).not.toThrow()
  stop()
  const mute = vi.fn(() => undefined) as never
  expect(() => { startPresence(mute, 'standard', () => 0)() }).not.toThrow()
})
