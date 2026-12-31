import { useUiText } from "../../lib/ui-text"
import { useEffect, useState } from 'react'
import { v4 as uuid } from 'uuid'
import { Plus, Trash2, Power, PowerOff, Pencil, LogIn, LogOut } from 'lucide-react'
import { useMCPStore } from '../../stores/mcpStore'
import { connectExternalServer, disconnectExternalServer } from '../../api/mcp/external-session'
import type { MCPServerConfig } from '../../api/mcp/types'
import { isRemoteUrl } from '../../lib/plugin-package'
import { McpAuthRequired, hasLogin, signIn, signOut } from '../../api/mcp/oauth'

export function MCPServerSettings() {
  const uiText = useUiText()

  const { servers, connectedServers, serverTools, addServer, updateServer, removeServer } = useMCPStore()
  const [showAddForm, setShowAddForm] = useState(false)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Add form state. `editingId` entscheidet, ob Speichern anlegt oder aendert.
  const [formName, setFormName] = useState('')
  const [formCommand, setFormCommand] = useState('')
  const [formArgs, setFormArgs] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formRemote, setFormRemote] = useState(false)
  const [formUrl, setFormUrl] = useState('')
  const [formToken, setFormToken] = useState('')
  const [formClientId, setFormClientId] = useState('')
  const [loggedIn, setLoggedIn] = useState<Record<string, boolean>>({})
  const [needsLogin, setNeedsLogin] = useState<Record<string, boolean>>({})

  // Quais servidores remotos já têm login guardado no cofre.
  useEffect(() => {
    let alive = true
    void Promise.all(servers.filter(item => item.url && item.oauth).map(async item => [item.id, await hasLogin(item.id)] as const)).then(list => { if (alive) setLoggedIn(Object.fromEntries(list)) })
    return () => { alive = false }
  }, [servers])

  const closeForm = () => {
    setFormName('')
    setFormCommand('')
    setFormArgs('')
    setFormRemote(false)
    setFormUrl('')
    setFormToken('')
    setFormClientId('')
    setEditingId(null)
    setShowAddForm(false)
  }

  /**
   * Einen bestehenden Eintrag zum Bearbeiten oeffnen.
   *
   * Bis 2.6.8 gab es das nicht, und die Meldung fuer einen nicht startbaren
   * Befehl riet trotzdem dazu, den Befehl zu aendern. Ein Tester ist am
   * 05.09.2026 darueber gestolpert: die Zeile trug nur Verbinden und
   * Entfernen, wer sich vertippt hatte, musste loeschen und alles neu
   * eintippen. `updateServer` lag im Store bereits fertig und getestet und
   * wurde von nirgends gerufen.
   */
  const handleEdit = (server: MCPServerConfig) => {
    setEditingId(server.id)
    setFormName(server.name)
    setFormCommand(server.command)
    setFormArgs(server.args.join(' '))
    setFormRemote(Boolean(server.url))
    setFormUrl(server.url ?? '')
    setFormToken('')
    setFormClientId(server.oauth?.clientId ?? '')
    setError(null)
    setShowAddForm(true)
  }

  const urlOk = isRemoteUrl(formUrl.trim())
  const canSave = Boolean(formName.trim()) && (formRemote ? urlOk : Boolean(formCommand.trim()))

  const handleSave = async () => {
    if (!canSave) return
    const old = editingId ? servers.find(item => item.id === editingId) : undefined
    const token = formToken.trim().replace(/^Bearer\s+/i, '')
    const keptHeaders = old?.url ? old.headers : undefined
    const staticAuth = Boolean(token) || Object.keys(keptHeaders ?? {}).some(key => key.toLowerCase() === 'authorization')
    const felder: Partial<MCPServerConfig> = formRemote
      ? {
        name: formName.trim(), command: '', args: [], url: formUrl.trim(),
        // Sem token novo, a edição mantém os cabeçalhos que já existiam.
        headers: token ? { Authorization: `Bearer ${token}` } : (old?.url ? old.headers : undefined),
        // Sem token no cabeçalho, o servidor pode usar login OAuth (botão Entrar na lista).
        oauth: staticAuth ? undefined : (formClientId.trim() ? { clientId: formClientId.trim() } : {}),
      }
      : {
        name: formName.trim(),
        command: formCommand.trim(),
        args: formArgs.trim() ? formArgs.trim().split(' ') : [],
        url: undefined, headers: undefined, oauth: undefined,
      }
    if (editingId) {
      // Ein laufender Server traegt noch den alten Befehl. Ihn stehen zu
      // lassen waere die schlimmere Haelfte des Fehlers: die Zeile zeigte
      // dann den neuen Befehl, waehrend der alte Prozess weiterlaeuft.
      if (connectedServers.includes(editingId)) await disconnectExternalServer(editingId)
      updateServer(editingId, felder)
    } else {
      addServer({ id: uuid(), name: '', command: '', args: [], ...felder, enabled: true })
    }
    closeForm()
  }

  const handleConnect = async (server: MCPServerConfig) => {
    setConnecting(server.id)
    setError(null)
    try {
      await connectExternalServer(server)
      setNeedsLogin(prev => ({ ...prev, [server.id]: false }))
    } catch (err) {
      if (err instanceof McpAuthRequired) setNeedsLogin(prev => ({ ...prev, [server.id]: true }))
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setConnecting(null)
    }
  }

  /** Abre o navegador para o login e conecta em seguida. Só roda por clique. */
  const handleSignIn = async (server: MCPServerConfig) => {
    setConnecting(server.id)
    setError(null)
    try {
      const target = server.oauth ? server : { ...server, oauth: {} }
      if (!server.oauth) updateServer(server.id, { oauth: {} })
      await signIn(target)
      setLoggedIn(prev => ({ ...prev, [server.id]: true }))
      setNeedsLogin(prev => ({ ...prev, [server.id]: false }))
      await connectExternalServer(target)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setConnecting(null)
    }
  }

  const handleSignOut = async (server: MCPServerConfig) => {
    if (connectedServers.includes(server.id)) await disconnectExternalServer(server.id)
    await signOut(server.id)
    setLoggedIn(prev => ({ ...prev, [server.id]: false }))
  }

  const handleRemove = async (id: string) => {
    await disconnectExternalServer(id)
    await signOut(id)
    removeServer(id)
  }

  return (
    <div className="space-y-3">
      <p className="text-[0.6rem] text-gray-500">{uiText("Connect external MCP servers to extend Agent capabilities with community tools.")}</p>

      {/* Server List */}
      {servers.map((server) => {
        const isConnected = connectedServers.includes(server.id)
        const tools = serverTools[server.id] || []
        const isLoading = connecting === server.id

        return (
          <div
            key={server.id}
            className={`px-3 py-2 rounded-lg border transition-colors ${
              isConnected
                ? 'bg-green-500/[0.03] border-green-500/20'
                : 'bg-white/[0.02] border-white/[0.06]'
            }`}
          >
            <div className="flex items-center gap-2">
              {/* Status dot */}
              <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isConnected ? 'bg-green-500' : 'bg-gray-600'
              }`} />

              {/* Name + command */}
              <div className="flex-1 min-w-0">
                <p className="text-[0.7rem] text-gray-300 font-medium">{server.name}</p>
                <p className="text-[0.55rem] text-gray-600 font-mono truncate">
                  {server.url ? server.url : `${server.command} ${server.args.join(' ')}`}
                </p>
              </div>

              {/* Tools count */}
              {isConnected && tools.length > 0 && (
                <span className="text-[0.55rem] text-green-400 font-medium">
                  {tools.length}{uiText(" tools")}</span>
              )}

              {/* Login OAuth (servidores remotos sem token fixo) */}
              {server.url && !Object.keys(server.headers ?? {}).some(key => key.toLowerCase() === 'authorization') && (
                loggedIn[server.id] ? (
                  <button onClick={() => void handleSignOut(server)} disabled={isLoading} className="p-1 rounded text-gray-500 hover:text-amber-400 hover:bg-amber-500/10 transition-colors" title="Sair (esquecer o login deste servidor)" aria-label={`Sair de ${server.name}`}>
                    <LogOut size={12} />
                  </button>
                ) : (
                  <button onClick={() => void handleSignIn(server)} disabled={isLoading} className={`px-1.5 py-0.5 rounded text-[0.55rem] flex items-center gap-1 transition-colors ${needsLogin[server.id] ? 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30' : 'text-gray-500 hover:text-blue-300 hover:bg-blue-500/10'}`} title="Entrar: abre o navegador para fazer login neste servidor" aria-label={`Entrar em ${server.name}`}>
                    <LogIn size={11} />Entrar
                  </button>
                )
              )}

              {/* Connect/Disconnect */}
              <button
                onClick={() => isConnected ? disconnectExternalServer(server.id) : handleConnect(server)}
                disabled={isLoading}
                className={`p-1 rounded transition-colors ${
                  isConnected
                    ? 'text-green-400 hover:text-red-400 hover:bg-red-500/10'
                    : 'text-gray-500 hover:text-green-400 hover:bg-green-500/10'
                }`}
                title={isConnected ? uiText("Disconnect") : uiText("Connect")}
              >
                {isLoading ? (
                  <div className="w-3 h-3 border border-gray-400 border-t-transparent rounded-full animate-spin" />
                ) : isConnected ? (
                  <PowerOff size={12} />
                ) : (
                  <Power size={12} />
                )}
              </button>

              {/* Edit */}
              <button
                onClick={() => handleEdit(server)}
                className="p-1 rounded text-gray-600 hover:text-gray-300 hover:bg-white/5 transition-colors"
                title={uiText("Edit server")}
              >
                <Pencil size={11} />
              </button>

              {/* Remove */}
              <button
                onClick={() => handleRemove(server.id)}
                className="p-1 rounded text-gray-600 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                title={uiText("Remove server")}
              >
                <Trash2 size={11} />
              </button>
            </div>

            {/* Expanded tool list */}
            {isConnected && tools.length > 0 && (
              <div className="mt-1.5 pt-1.5 border-t border-white/5 space-y-0.5">
                {tools.map((t) => (
                  <div key={t.name} className="flex items-center gap-1.5">
                    <span className="text-[0.55rem] text-gray-500 font-mono">{t.name}</span>
                    <span className="text-[0.5rem] text-gray-600 truncate">{t.description}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {/* Error */}
      {error && (
        <p className="text-[0.6rem] text-red-400 px-2">{error}</p>
      )}

      {/* Add Server Form */}
      {showAddForm ? (
        <div className="space-y-2 p-3 rounded-lg border border-white/10 bg-white/[0.02]">
          <input
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder={uiText("Server name")}
            className="w-full px-2 py-1 rounded bg-white/5 border border-white/10 text-[0.65rem] text-gray-300 placeholder-gray-600 focus:border-white/20 outline-none"
          />
          <div className="flex gap-1.5 text-[0.6rem]">
            <button type="button" onClick={() => setFormRemote(false)} className={`px-2 py-0.5 rounded border ${!formRemote ? 'border-white/30 text-gray-200' : 'border-white/10 text-gray-500'}`}>Local (comando)</button>
            <button type="button" onClick={() => setFormRemote(true)} className={`px-2 py-0.5 rounded border ${formRemote ? 'border-white/30 text-gray-200' : 'border-white/10 text-gray-500'}`}>Remoto (URL)</button>
          </div>
          {formRemote ? (<>
            <input
              value={formUrl}
              onChange={(e) => setFormUrl(e.target.value)}
              placeholder="https://servidor.exemplo.com/mcp"
              aria-label="Endereço do servidor remoto"
              className="w-full px-2 py-1 rounded bg-white/5 border border-white/10 text-[0.65rem] text-gray-300 placeholder-gray-600 font-mono focus:border-white/20 outline-none"
            />
            {formUrl.trim() && !urlOk && <p className="text-[0.55rem] text-red-400">Use https:// (http só para localhost), sem usuário e senha no endereço.</p>}
            <input
              type="password" autoComplete="off"
              value={formToken}
              onChange={(e) => setFormToken(e.target.value)}
              placeholder={editingId ? 'Token (deixe vazio para manter o atual)' : 'Token de acesso (opcional)'}
              aria-label="Token de acesso"
              className="w-full px-2 py-1 rounded bg-white/5 border border-white/10 text-[0.65rem] text-gray-300 placeholder-gray-600 font-mono focus:border-white/20 outline-none"
            />
            <input
              value={formClientId}
              onChange={(e) => setFormClientId(e.target.value)}
              placeholder="Client ID do login (só se o servidor não registrar sozinho)"
              aria-label="Client ID do login OAuth"
              className="w-full px-2 py-1 rounded bg-white/5 border border-white/10 text-[0.65rem] text-gray-300 placeholder-gray-600 font-mono focus:border-white/20 outline-none"
            />
            <p className="text-[0.55rem] text-gray-500">Com token: ele é enviado como Authorization: Bearer. Sem token: use o botão Entrar na lista para fazer login pelo navegador (OAuth). Se o servidor exigir Client ID, registre os retornos http://127.0.0.1:17872, 17873 e 17874 em /callback.</p>
          </>) : (<>
            <input
              value={formCommand}
              onChange={(e) => setFormCommand(e.target.value)}
              placeholder={uiText("Command (only npx or uvx)")}
              className="w-full px-2 py-1 rounded bg-white/5 border border-white/10 text-[0.65rem] text-gray-300 placeholder-gray-600 font-mono focus:border-white/20 outline-none"
            />
            <input
              value={formArgs}
              onChange={(e) => setFormArgs(e.target.value)}
              placeholder={uiText("Args (e.g. -y @modelcontextprotocol/server-filesystem /path)")}
              className="w-full px-2 py-1 rounded bg-white/5 border border-white/10 text-[0.65rem] text-gray-300 placeholder-gray-600 font-mono focus:border-white/20 outline-none"
            />
          </>)}
          <div className="flex gap-1.5">
            <button
              onClick={handleSave}
              disabled={!canSave}
              className="px-3 py-1 rounded text-[0.6rem] font-medium bg-green-500/15 border border-green-500/30 text-green-300 hover:bg-green-500/25 disabled:opacity-40 transition-colors"
            >
              {editingId ? uiText("Save Changes") : uiText("Add Server")}
            </button>
            <button
              onClick={closeForm}
              className="px-3 py-1 rounded text-[0.6rem] text-gray-500 hover:text-gray-300 transition-colors"
            >{uiText("Cancel")}</button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setShowAddForm(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[0.65rem] text-gray-500 hover:text-gray-300 bg-white/[0.03] hover:bg-white/5 border border-white/10 hover:border-white/20 transition-colors w-full justify-center"
        >
          <Plus size={12} />{uiText("Add MCP Server")}</button>
      )}
    </div>
  )
}
