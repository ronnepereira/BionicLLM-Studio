import { useMCPStore } from '../../stores/mcpStore'
import { toolRegistry } from './tool-registry'
import type { MCPExternalClient } from './external-client'
import type { MCPServerConfig } from './types'

const clients = new Map<string, MCPExternalClient>()

function clearServer(id: string) {
  clients.delete(id)
  toolRegistry.unregisterServer(id)
  useMCPStore.getState().setConnected(id, false)
  useMCPStore.getState().clearServerTools(id)
}

export async function connectExternalServer(server: MCPServerConfig) {
  const { MCPExternalClient } = await import('./external-client')
  const client = new MCPExternalClient(server, {
    onExit: id => { if (clients.get(id) === client) clearServer(id) },
  })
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
