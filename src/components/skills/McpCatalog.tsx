import { useMemo, useState } from 'react'
import { ExternalLink, Download, Check } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { useUiText } from '../../lib/ui-text'
import { useMCPStore } from '../../stores/mcpStore'
import { connectExternalServer } from '../../api/mcp/external-session'
import { searchMcpRegistry } from '../../api/mcp-registry'
import { openExternal } from '../../api/backend'
import { buildServerConfig, catalogServerId, commandLine, CURATED_MCP, planInstall, type McpCatalogEntry } from '../../lib/mcp-catalog'

const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 dark:border-white/15 px-3 py-2 text-sm hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-50'
const field = 'w-full rounded-lg border border-gray-300 dark:border-white/15 bg-transparent px-3 py-2 text-sm'

function InstallDialog({ entry, onClose, onDone }: { entry: McpCatalogEntry; onClose: () => void; onDone: (message: string) => void }) {
  const text = useUiText()
  const addServer = useMCPStore((state) => state.addServer)
  const plan = useMemo(() => planInstall(entry), [entry])
  const [positional, setPositional] = useState<string[]>([])
  const [env, setEnv] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!plan.ok) {
    return <Modal open title={entry.title} onClose={onClose} maxWidth="max-w-xl">
      <div className="space-y-3"><p className="text-sm">{plan.reason}</p>
        <div className="flex gap-2">{entry.repository && <button className={button} onClick={() => void openExternal(entry.repository)}><ExternalLink size={13} />{text('View project')}</button>}<button className={button} onClick={onClose}>{text('Close')}</button></div></div>
    </Modal>
  }

  const preview = commandLine(plan.command, [...plan.baseArgs, ...positional.map((value) => value.trim()).filter(Boolean)])
  const install = async () => {
    const built = buildServerConfig(entry, plan, { env, positional })
    if (!built.ok) { setError(built.reason); return }
    setBusy(true); setError(null)
    const config = { id: built.id, name: built.name, command: built.command, args: built.args, env: built.env, enabled: true, initializeTimeoutMs: 10 * 60 * 1000 }
    addServer(config)
    let message = text('{v0} installed.', { v0: entry.title })
    try { await connectExternalServer(config) } catch (err) {
      message = text('{v0} was added but could not connect: {v1}', { v0: entry.title, v1: err instanceof Error ? err.message : String(err) })
    }
    setBusy(false)
    onDone(entry.afterInstall ? `${message} ${entry.afterInstall}` : message)
  }

  return <Modal open title={text('Install {v0}', { v0: entry.title })} onClose={onClose} maxWidth="max-w-xl">
    <div className="space-y-3">
      <p className="text-sm text-gray-500 dark:text-gray-400">{entry.description}</p>
      <div><p className="text-xs font-medium mb-1">{text('This exact command will run on your PC')}</p>
        <pre className="overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/5 dark:bg-white/5 p-2 text-xs">{preview}</pre>
        <p className="mt-1 text-xs text-gray-500">{text('Requires {v0} installed. The first start may download the server and take a few minutes.', { v0: plan.prerequisite })}</p></div>
      {plan.pkg.positional.map((spec, index) => <label key={index} className="block text-sm"><span className="text-xs font-medium">{spec.name}{spec.required ? ' *' : ''}</span>
        <input className={field} value={positional[index] ?? ''} onChange={(event) => setPositional((old) => { const next = [...old]; next[index] = event.target.value; return next })} aria-label={spec.name} />
        {spec.description && <span className="text-xs text-gray-500">{spec.description}</span>}</label>)}
      {plan.pkg.env.map((spec) => <label key={spec.name} className="block text-sm"><span className="text-xs font-medium">{spec.name}{spec.required ? ' *' : ''}</span>
        <input className={field} type={spec.secret ? 'password' : 'text'} autoComplete="off" value={env[spec.name] ?? spec.defaultValue} onChange={(event) => setEnv((old) => ({ ...old, [spec.name]: event.target.value }))} aria-label={spec.name} />
        {spec.description && <span className="text-xs text-gray-500">{spec.description}</span>}</label>)}
      {entry.afterInstall && <p className="rounded-lg border border-amber-500/30 p-2 text-xs text-amber-700 dark:text-amber-300">{entry.afterInstall}</p>}
      {entry.origin === 'registry' && <p className="text-xs text-gray-500">{text('This server comes from the public MCP registry, which does not vouch for its safety. Only install servers you trust: they run code on your computer.')}</p>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <div className="flex gap-2"><button className={button} disabled={busy} onClick={() => void install()}><Download size={14} />{busy ? text('Installing…') : text('Install and connect')}</button><button className={button} onClick={onClose}>{text('Cancel')}</button></div>
    </div>
  </Modal>
}

export function McpCatalog() {
  const text = useUiText()
  const servers = useMCPStore((state) => state.servers)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<McpCatalogEntry[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [chosen, setChosen] = useState<McpCatalogEntry | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const needle = query.trim().toLocaleLowerCase()
  const curated = CURATED_MCP.filter((entry) => !needle || [entry.title, entry.description, entry.name].some((value) => value.toLocaleLowerCase().includes(needle)))
  const search = async (more: boolean) => {
    setLoading(true); setSearchError(null)
    try {
      const page = await searchMcpRegistry(query, more ? cursor : null)
      setResults((old) => (more && old ? [...old, ...page.entries.filter((entry) => !old.some((known) => known.name === entry.name))] : page.entries))
      setCursor(page.nextCursor)
    } catch (err) { setSearchError(err instanceof Error ? err.message : String(err)) } finally { setLoading(false) }
  }
  const installed = (entry: McpCatalogEntry) => servers.some((server) => server.id === catalogServerId(entry.name))

  const card = (entry: McpCatalogEntry) => <article key={entry.name} className="flex flex-col gap-2 rounded-lg border border-gray-200 dark:border-white/10 p-3">
    <div><h4 className="font-semibold break-words">{entry.title}</h4><p className="text-xs text-gray-500">{entry.origin === 'curated' ? text('Curated list') : text('Official MCP registry')}{entry.version && ` · ${entry.version}`}</p></div>
    <p className="text-sm text-gray-500 dark:text-gray-400 break-words">{entry.description}</p>
    <div className="mt-auto flex flex-wrap gap-2">
      {installed(entry) ? <span className="inline-flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400"><Check size={14} />{text('Installed')}</span>
        : <button className={button} onClick={() => setChosen(entry)} aria-label={text('Install {v0}', { v0: entry.title })}><Download size={14} />{text('Install')}</button>}
      {entry.repository && <button className={button} onClick={() => void openExternal(entry.repository)}><ExternalLink size={13} />{text('View project')}</button>}
    </div>
  </article>

  return <section aria-label={text('MCP server catalog')} className="space-y-3">
    <div><h3 className="text-base font-semibold">{text('MCP server catalog')}</h3>
      <p className="text-sm text-gray-500 dark:text-gray-400">{text('Install a server in one click. The app shows the exact command before anything runs.')}</p></div>
    <div className="flex flex-wrap gap-2">
      <input className={`${field} max-w-sm`} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void search(false) }} placeholder={text('Search servers (e.g. blender, github, sql)')} aria-label={text('Search servers')} />
      <button className={button} disabled={loading} onClick={() => void search(false)}>{loading && !cursor ? text('Searching…') : text('Search the official registry')}</button>
    </div>
    {notice && <p role="status" className="rounded-lg border border-emerald-500/30 p-3 text-sm break-words">{notice}</p>}
    <div className="grid gap-3 md:grid-cols-2">{curated.map(card)}</div>
    {searchError && <p role="alert" className="text-sm text-red-500">{searchError}</p>}
    {results && <>
      <h4 className="text-sm font-medium">{text('Official registry results')} · {results.length}</h4>
      {results.length === 0 ? <p className="text-sm text-gray-500">{text('No servers found.')}</p> : <div className="grid gap-3 md:grid-cols-2">{results.map(card)}</div>}
      {cursor && <button className={button} disabled={loading} onClick={() => void search(true)}>{text('Load more')}</button>}
    </>}
    {chosen && <InstallDialog entry={chosen} onClose={() => setChosen(null)} onDone={(message) => { setChosen(null); setNotice(message) }} />}
  </section>
}
