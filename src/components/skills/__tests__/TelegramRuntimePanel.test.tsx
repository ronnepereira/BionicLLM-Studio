/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({
  native: true, start: vi.fn(), stop: vi.fn(), setAutoReply: vi.fn(), send: vi.fn(), discard: vi.fn(), text: (source: string) => source,
  state: { phase: 'idle', view: null as unknown, error: '' },
}))
const agent = { id: 'profile', name: 'Atendimento', instructions: 'Atenda bem.', model: 'openai::test' }
vi.mock('../../../api/studio-telegram', () => ({ telegramAvailable: () => fake.native }))
vi.mock('../../../stores/telegramRuntimeStore', () => ({ useTelegramRuntimeStore: () => ({ ...fake.state, start: fake.start, stop: fake.stop, setAutoReply: fake.setAutoReply, send: fake.send, discard: fake.discard }) }))
vi.mock('../../../stores/agentProfileStore', () => ({ useAgentProfileStore: (selector: (state: unknown) => unknown) => selector({ profiles: [agent] }) }))
vi.mock('../../../lib/ui-text', () => ({ useUiText: () => fake.text }))
import { TelegramRuntimePanel } from '../TelegramRuntimePanel'
afterEach(cleanup)
beforeEach(() => {
  fake.native = true; fake.state = { phase: 'idle', view: null, error: '' }
  for (const mock of [fake.start, fake.stop, fake.setAutoReply, fake.send, fake.discard]) mock.mockReset().mockResolvedValue(undefined)
})
it('starts in review mode and only enables automatic sending through an explicit selection', async () => {
  render(<TelegramRuntimePanel configured />)
  const toggle = screen.getByRole('switch') as HTMLInputElement
  expect(toggle.checked).toBe(false)
  fireEvent.change(screen.getByLabelText('Assigned agent'), { target: { value: agent.id } })
  fireEvent.change(screen.getByLabelText('Allowed chat IDs'), { target: { value: '123,-100456' } })
  fireEvent.click(screen.getByText('Activate receiver'))
  await waitFor(() => expect(fake.start).toHaveBeenCalledWith({ chats: [123, -100456], agent_id: agent.id, auto_reply: false, natural: 'standard' }, agent))
  fireEvent.click(toggle)
  fireEvent.click(screen.getByText('Activate receiver'))
  await waitFor(() => expect(fake.start).toHaveBeenLastCalledWith({ chats: [123, -100456], agent_id: agent.id, auto_reply: true, natural: 'standard' }, agent))
  expect(fake.send).not.toHaveBeenCalled()
})
it('refuses a wildcard instead of enabling replies to everybody', async () => {
  render(<TelegramRuntimePanel configured />)
  fireEvent.change(screen.getByLabelText('Assigned agent'), { target: { value: agent.id } })
  fireEvent.change(screen.getByLabelText('Allowed chat IDs'), { target: { value: '*' } })
  fireEvent.click(screen.getByText('Activate receiver'))
  await screen.findByRole('alert')
  expect(fake.start).not.toHaveBeenCalled()
})
it('sends a saved draft only on a user click and offers no resend for uncertainty', async () => {
  fake.state.phase = 'listening'
  fake.state.view = { active: true, saved: { config: { agent_id: agent.id, chats: [123], auto_reply: false }, history: [
    { id: 'draft-1', chat_id: 123, text: 'Olá', reply: 'Olá de volta', status: 'draft' },
    { id: 'uncertain-1', chat_id: 123, text: 'Outra mensagem', reply: 'Resposta', status: 'uncertain' },
  ] } }
  render(<TelegramRuntimePanel configured />)
  expect(fake.send).not.toHaveBeenCalled()
  expect(screen.getAllByText('Send reply')).toHaveLength(1)
  fireEvent.click(screen.getByText('Send reply'))
  await waitFor(() => expect(fake.send).toHaveBeenCalledWith('draft-1'))
  fireEvent.click(screen.getByText('Stop receiver'))
  expect(fake.stop).toHaveBeenCalledOnce()
})
it('answers every chat only after an explicit choice and a confirmation', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  render(<TelegramRuntimePanel configured />)
  fireEvent.change(screen.getByLabelText('Assigned agent'), { target: { value: agent.id } })
  const activate = screen.getByText('Activate receiver').closest('button') as HTMLButtonElement
  expect(activate.disabled).toBe(true)
  const every = screen.getByLabelText(/qualquer conversa, inclusive grupos/) as HTMLInputElement
  expect(every.checked).toBe(false)
  fireEvent.click(every)
  expect((screen.getByLabelText('Allowed chat IDs') as HTMLTextAreaElement).disabled).toBe(true)
  expect(activate.disabled).toBe(false)
  fireEvent.click(activate)
  expect(confirm).toHaveBeenCalledOnce()
  expect(fake.start).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  fireEvent.click(activate)
  await waitFor(() => expect(fake.start).toHaveBeenCalledWith({ chats: [], agent_id: agent.id, auto_reply: false, all_chats: true, natural: 'standard' }, agent))
  confirm.mockRestore()
})
it('toggles automatic replies live while the receiver keeps running', () => {
  fake.state.phase = 'listening'
  fake.state.view = { active: true, saved: { config: { agent_id: agent.id, chats: [123], auto_reply: false }, history: [] } }
  render(<TelegramRuntimePanel configured />)
  const toggle = screen.getByRole('switch') as HTMLInputElement
  expect(toggle.disabled).toBe(false)
  expect(toggle.checked).toBe(false)
  fireEvent.click(toggle)
  expect(fake.setAutoReply).toHaveBeenCalledWith(true)
  expect(fake.start).not.toHaveBeenCalled()
  expect(fake.stop).not.toHaveBeenCalled()
})
it('leva a naturalidade escolhida para a ativação e a bloqueia com o receptor ligado', async () => {
  const { rerender } = render(<TelegramRuntimePanel configured />)
  const select = screen.getByLabelText('Naturalidade das respostas automáticas') as HTMLSelectElement
  expect(select.value).toBe('standard')
  fireEvent.change(select, { target: { value: 'max' } })
  fireEvent.change(screen.getByLabelText('Assigned agent'), { target: { value: agent.id } })
  fireEvent.change(screen.getByLabelText('Allowed chat IDs'), { target: { value: '123' } })
  fireEvent.click(screen.getByText('Activate receiver'))
  await waitFor(() => expect(fake.start).toHaveBeenCalledWith({ chats: [123], agent_id: agent.id, auto_reply: false, natural: 'max' }, agent))
  fake.state = { phase: 'listening', view: { active: true, saved: { config: { chats: [123], agent_id: agent.id, auto_reply: false, natural: 'max' }, history: [] } }, error: '' }
  rerender(<TelegramRuntimePanel configured />)
  expect((screen.getByLabelText('Naturalidade das respostas automáticas') as HTMLSelectElement).disabled).toBe(true)
})
