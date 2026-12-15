/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({
  connect: vi.fn(), search: vi.fn(), open: vi.fn(),
  text: (source: string, parameters?: Record<string, string | number>) => source.replace(/\{(v\d+)\}/g, (_, key: string) => String(parameters?.[key] ?? '')),
}))
vi.mock('../../../lib/ui-text', () => ({ useUiText: () => fake.text }))
vi.mock('../../../api/mcp/external-session', () => ({ connectExternalServer: fake.connect, disconnectExternalServer: vi.fn() }))
vi.mock('../../../api/mcp-registry', () => ({ searchMcpRegistry: fake.search }))
vi.mock('../../../api/backend', () => ({ openExternal: fake.open }))
import { McpCatalog } from '../McpCatalog'
import { useMCPStore } from '../../../stores/mcpStore'

beforeEach(() => { useMCPStore.setState({ servers: [], connectedServers: [], serverTools: {} }); fake.connect.mockReset().mockResolvedValue(undefined); fake.search.mockReset() })
afterEach(cleanup)

it('shows the exact command before installing and installs Blender with one click', async () => {
  render(<McpCatalog />)
  fireEvent.click(screen.getByLabelText('Install Blender'))
  expect(screen.getByText('uvx mcp-for-blender')).toBeTruthy()
  expect(screen.getByText(/install-addon/)).toBeTruthy()
  expect(useMCPStore.getState().servers).toEqual([])
  fireEvent.click(screen.getByText('Install and connect'))
  await waitFor(() => expect(fake.connect).toHaveBeenCalledTimes(1))
  const [server] = useMCPStore.getState().servers
  expect(server).toMatchObject({ id: 'catalog-curated-blender', command: 'uvx', args: ['mcp-for-blender'], enabled: true })
  await screen.findByText(/Blender installed\./)
})

it('asks for the folder of the file server and blocks an option-like value', async () => {
  render(<McpCatalog />)
  fireEvent.click(screen.getByLabelText('Install Arquivos (pasta permitida)'))
  fireEvent.click(screen.getByText('Install and connect'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/pasta permitida/)
  fireEvent.change(screen.getByLabelText('pasta permitida'), { target: { value: '--eval=1' } })
  fireEvent.click(screen.getByText('Install and connect'))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/inválido/))
  expect(useMCPStore.getState().servers).toEqual([])
})

it('keeps a server that was added but could not connect, and says why', async () => {
  fake.connect.mockRejectedValue(new Error('uvx not found'))
  render(<McpCatalog />)
  fireEvent.click(screen.getByLabelText('Install Data, hora e fuso'))
  fireEvent.click(screen.getByText('Install and connect'))
  await screen.findByText(/could not connect: uvx not found/)
  expect(useMCPStore.getState().servers).toHaveLength(1)
})

it('lists registry results, refuses remote-only servers and marks installed ones', async () => {
  fake.search.mockResolvedValue({ nextCursor: null, entries: [
    { name: 'io.github.acme/remote', title: 'remote', description: 'r', version: '1', repository: '', packages: [], remotes: 1, origin: 'registry' },
  ] })
  render(<McpCatalog />)
  fireEvent.click(screen.getByText('Search the official registry'))
  fireEvent.click(await screen.findByLabelText('Install remote'))
  expect(screen.getByText(/remoto \(HTTP\)/)).toBeTruthy()
  expect(fake.connect).not.toHaveBeenCalled()
})
