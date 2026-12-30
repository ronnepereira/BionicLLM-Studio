import { useMCPStore } from '../../stores/mcpStore'
import { toolRegistry } from './tool-registry'
import type { MCPExternalClient } from './external-client'
import type { MCPHttpClient } from './external-http-client'
import type { MCPServerConfig } from './types'

const clients = new Map<string, MCPExternalClient | MCPHttpClient>()

function clearServer(id: string) {
  clients.delete(id)
  toolRegistry.unregisterServer(id)
  useMCPStore.getState().setConnected(id, false)
  useMCPStore.getState().clearServerTools(id)
}

export async function connectExternalServer(server: MCPServerConfig) {
  const onExit = (id: string) => { if (clients.get(id) === client) clearServer(id) }
  const client = server.url
    ? new (await import('./external-http-client')).MCPHttpClient(server)
    : new (await import('./external-client')).MCPExternalClient(server, { onExit })
  const tools = await client.connect()
  clients.set(server.id, client)
  useMCPStore.getState().setConnected(server.id, true)
  useMCPStore.getState().setServerTools(server.id, tools)
  toolRegistry.registerExternal(server.id, tools, (name, args) => client.callTool(name, args))
}

export async function disconnectExternalServer(id: string) {
  await clients.get(id)?.disconnect()
  clearServer(id)
}
