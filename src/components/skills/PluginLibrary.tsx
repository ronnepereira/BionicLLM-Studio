import { useEffect, useMemo, useState } from 'react'
import { Bot, BookOpen, Check, ChevronLeft, ChevronRight, ExternalLink, Loader2, Plug, Plus, RefreshCw, Terminal, Trash2, TriangleAlert, Wrench } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { openExternal } from '../../api/backend'
import { commandLine } from '../../lib/mcp-catalog'
import { pluginKey, type PluginListing } from '../../lib/plugin-package'
import { usePluginLibraryStore, type Inspection, type InstalledPlugin, type InstallResult } from '../../stores/pluginLibraryStore'

const PAGE_SIZE = 24
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 dark:border-white/15 px-3 py-2 text-sm hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-50'
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#1f6feb] px-3 py-2 text-sm font-medium text-white hover:bg-[#1a5fd0] disabled:opacity-50'
const field = 'w-full rounded-lg border border-gray-300 dark:border-white/15 bg-white dark:bg-lu-panel px-3 py-2 text-sm text-gray-900 dark:text-gray-100'

const hue = (name: string) => [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7)

/** Miniatura: avatar do dono no GitHub; se não carregar, um quadrado com a inicial. */
export function PluginThumb({ name, owner, size = 44 }: { name: string; owner?: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  const style = { width: size, height: size }
  if (owner && !broken) {
    return <img src={`https://github.com/${encodeURIComponent(owner)}.png?size=${size * 2}`} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} style={style} className="shrink-0 rounded-xl border border-gray-200 object-cover dark:border-white/10" />
  }
  return <span aria-hidden="true" style={{ ...style, background: `hsl(${hue(name)} 45% 42%)` }} className="flex shrink-0 items-center justify-center rounded-xl text-base font-semibold text-white">{name.slice(0, 1).toUpperCase()}</span>
}

interface Entry { marketplaceId: string; listing: PluginListing }

function Card({ entry, installed, onOpen }: { entry: Entry; installed: boolean; onOpen: () => void }) {
  const { listing } = entry
  return <article className="group flex min-w-0 flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 transition-colors hover:border-lu-accent-edge dark:border-white/10 dark:bg-white/[0.02]" data-testid="plugin-card">
    <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 flex-col gap-3 text-left" aria-label={`Abrir ${listing.name}`}>
      <span className="flex items-start gap-3">
        <PluginThumb name={listing.name} owner={listing.source?.owner} />
        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{listing.name}</span><span className="block truncate text-xs text-gray-500">{listing.author || listing.source?.owner || entry.marketplaceId}</span></span>
      </span>
      <span className="line-clamp-3 text-sm text-gray-600 dark:text-gray-400">{listing.description || 'Sem descrição.'}</span>
    </button>
    <div className="flex items-center justify-between gap-2">
      <span className="truncate rounded-full bg-blue-500/10 px-2 py-0.5 text-[0.65rem] text-blue-600 dark:text-blue-400">{listing.category || 'plugin'}</span>
      {installed
        ? <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400"><Check size={13} />Instalado</span>
        : listing.source
          ? <button className={`${button} px-2.5 py-1 text-xs`} onClick={onOpen}><Plus size={13} />Instalar</button>
          : <span className="text-xs text-gray-500" title={listing.unsupported}>Indisponível</span>}
    </div>
  </article>
}

function PluginDialog({ entry, installed, onClose }: { entry: Entry; installed: InstalledPlugin | undefined; onClose: () => void }) {
  const { listing, marketplaceId } = entry
  const { inspect, install, remove } = usePluginLibraryStore.getState()
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; data?: Inspection; error?: string }>({ status: installed || !listing.source ? 'idle' : 'loading' })
  const [env, setEnv] = useState<Record<string, Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<InstallResult | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  useEffect(() => {
    if (installed || !listing.source) return
    let alive = true
    inspect(listing).then(data => { if (alive) setState({ status: 'ready', data }) })
      .catch(err => { if (alive) setState({ status: 'error', error: err instanceof Error ? err.message : String(err) }) })
    return () => { alive = false }
  }, [inspect, installed, listing])

  const doInstall = async () => {
    if (state.status !== 'ready' || !state.data) return
    setBusy(true); setError('')
    try { setResult(await install(marketplaceId, listing, state.data, env)) } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    setBusy(false)
  }
  const doRemove = async () => {
    setBusy(true); setError('')
    try { await remove(pluginKey(marketplaceId, listing.name)); onClose() } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }
  const data = state.data
  const runnable = data?.servers.filter(server => !server.unsupported) ?? []
  const skipped = data?.servers.filter(server => server.unsupported) ?? []
  const nothing = Boolean(data) && data!.plan.skills.length === 0 && data!.plan.commands.length === 0 && data!.plan.agents.length === 0 && runnable.length === 0

  return <Modal open title={listing.name} onClose={onClose} maxWidth="max-w-2xl">
    <div className="space-y-4">
      <div className="flex items-start gap-3"><PluginThumb name={listing.name} owner={listing.source?.owner} size={56} />
        <div className="min-w-0 flex-1"><p className="text-xs text-gray-500">{[listing.author, listing.version && `v${listing.version}`, marketplaceId].filter(Boolean).join(' · ')}</p>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{listing.description || 'Sem descrição.'}</p></div></div>

      {!installed && !listing.source && <p role="alert" className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-700 dark:text-amber-300">Este plugin não pode ser instalado aqui: {listing.unsupported}</p>}
      {installed && !result && <div className="space-y-2 text-sm"><p className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400"><Check size={15} />Instalado: {[`${installed.skillIds.length} skill(s)`, installed.commands.length > 0 && `${installed.commands.length} comando(s) /`, installed.agentIds.length > 0 && `${installed.agentIds.length} agente(s)`, installed.serverIds.length > 0 && `${installed.serverIds.length} servidor(es) MCP`].filter(Boolean).join(', ')}.</p>
        {(installed.notUsed.commands > 0 || installed.notUsed.agents > 0 || installed.notUsed.hooks || installed.notUsed.servers.length > 0) && <p className="text-xs text-gray-500">Não usado nesta versão: {[installed.notUsed.commands > 0 && `${installed.notUsed.commands} comando(s) ignorado(s)`, installed.notUsed.agents > 0 && `${installed.notUsed.agents} agente(s) ignorado(s)`, installed.notUsed.hooks && 'hooks', ...installed.notUsed.servers.map(name => `servidor ${name}`)].filter(Boolean).join(', ')}.</p>}</div>}
      {state.status === 'loading' && <p role="status" className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={15} className="animate-spin" />Lendo o conteúdo do plugin…</p>}
      {state.status === 'error' && <p role="alert" className="rounded-lg border border-red-400/40 p-3 text-sm text-red-600 dark:text-red-400">Não foi possível ler o plugin: {state.error}</p>}

      {data && !result && <div className="space-y-3 text-sm">
        {nothing && <p role="alert" className="rounded-lg border border-amber-500/30 p-3 text-amber-700 dark:text-amber-300">Nada neste plugin pode ser instalado ainda: ele não traz skills, comandos nem agentes, e os servidores dele não são suportados nesta versão.</p>}
        <section><h3 className="mb-1 flex items-center gap-2 font-medium"><BookOpen size={15} />Skills ({data.plan.skills.length})</h3>
          {data.plan.skills.length ? <p className="text-gray-600 dark:text-gray-400">{data.plan.skills.slice(0, 12).map(skill => skill.name).join(', ')}{data.plan.skills.length > 12 && `… e mais ${data.plan.skills.length - 12}`}. Entram ativas, se couberem no limite de skills ativas. Os arquivos de texto de apoio (referências, modelos e scripts para leitura) vão junto{data.plan.skills.reduce((sum, skill) => sum + skill.files.length, 0) > 0 && ` — ${data.plan.skills.reduce((sum, skill) => sum + skill.files.length, 0)} neste plugin`}; o modelo os abre sob demanda. Scripts são lidos, não executados.</p> : <p className="text-gray-500">Este plugin não traz skills.</p>}</section>
        {data.plan.commands.length > 0 && <section><h3 className="mb-1 flex items-center gap-2 font-medium"><Terminal size={15} />Comandos / ({data.plan.commands.length})</h3>
          <p className="text-gray-600 dark:text-gray-400">{data.plan.commands.slice(0, 12).map(command => `/${command.name}`).join(', ')}{data.plan.commands.length > 12 && `… e mais ${data.plan.commands.length - 12}`}. Aparecem ao digitar / no chat. Comandos que executam programas do sistema antes do pedido são ignorados.</p></section>}
        {data.plan.agents.length > 0 && <section><h3 className="mb-1 flex items-center gap-2 font-medium"><Bot size={15} />Agentes ({data.plan.agents.length})</h3>
          <p className="text-gray-600 dark:text-gray-400">{data.plan.agents.slice(0, 12).map(agent => agent.name).join(', ')}{data.plan.agents.length > 12 && `… e mais ${data.plan.agents.length - 12}`}. Entram no menu Agentes com o modelo que você escolher; o modelo e as ferramentas definidos pelo plugin não são usados.</p></section>}
        {runnable.length > 0 && <section><h3 className="mb-1 flex items-center gap-2 font-medium"><Plug size={15} />Servidores MCP ({runnable.length})</h3>
          <p className="mb-2 text-xs text-gray-500">Servidores locais executam comandos no seu PC; servidores remotos recebem o que o modelo enviar às ferramentas deles. Instale só se confiar na origem do plugin.</p>
          {runnable.map(server => <div key={server.name} className="mb-2 rounded-lg border border-gray-200 p-3 dark:border-white/10"><p className="text-xs font-medium">{server.name}</p>
            <pre className="mt-1 overflow-auto whitespace-pre-wrap break-all rounded bg-black/5 p-2 text-xs dark:bg-white/5">{server.url ? `Servidor remoto: ${server.url}${Object.keys(server.headers ?? {}).length ? `\nCabeçalhos: ${Object.keys(server.headers ?? {}).join(', ')}` : ''}` : commandLine(server.command as string, server.args)}</pre>
            {server.envInputs.map(name => <label key={name} className="mt-2 block text-xs font-medium">{name} *<input type="password" autoComplete="off" aria-label={name} className={`${field} mt-1`} value={env[server.name]?.[name] ?? ''} onChange={event => setEnv(old => ({ ...old, [server.name]: { ...old[server.name], [name]: event.target.value } }))} /></label>)}</div>)}</section>}
        {(skipped.length > 0 || data.plan.hasHooks) && <section className="rounded-lg border border-gray-200 p-3 text-xs text-gray-500 dark:border-white/10"><h3 className="mb-1 flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300"><Wrench size={14} />Ainda não usado pelo app</h3>
          <ul className="list-disc space-y-0.5 pl-4">{data.plan.hasHooks && <li>Hooks</li>}{skipped.map(server => <li key={server.name}>Servidor {server.name}: {server.unsupported}</li>)}</ul></section>}
      </div>}

      {result && <div role="status" className="space-y-1 rounded-lg border border-emerald-500/30 p-3 text-sm text-emerald-700 dark:text-emerald-300"><p>{result.message}</p>
        {result.skills > result.skillsEnabled && <p className="text-xs">{result.skills - result.skillsEnabled} skill(s) ficaram desativadas por causa do limite de texto das skills ativas. Ative as que quiser na aba Skills.</p>}
        {result.skillsFailed > 0 && <p className="text-xs">{result.skillsFailed} skill(s) não puderam ser importadas.</p>}</div>}
      {error && <p role="alert" className="flex gap-2 rounded-lg border border-red-400/40 p-3 text-sm text-red-600 dark:text-red-400"><TriangleAlert size={16} className="mt-0.5 shrink-0" />{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {result ? <button className={primary} onClick={onClose}>Concluir</button>
          : installed ? <button className={`${button} text-red-600 dark:text-red-400`} disabled={busy} onClick={() => confirmRemove ? void doRemove() : setConfirmRemove(true)}><Trash2 size={14} />{confirmRemove ? 'Confirmar remoção' : 'Remover'}</button>
            : listing.source && <button className={primary} disabled={busy || state.status !== 'ready' || nothing} onClick={() => void doInstall()}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}{busy ? 'Instalando…' : 'Instalar'}</button>}
        {!result && <button className={button} onClick={onClose}>{confirmRemove ? 'Cancelar' : 'Fechar'}</button>}
        {listing.homepage && <button className={`${button} ml-auto`} onClick={() => void openExternal(listing.homepage)}><ExternalLink size={13} />Página do projeto</button>}
      </div>
    </div>
  </Modal>
}

export function PluginLibrary({ query }: { query: string }) {
  const { marketplaces, installed, catalogs, refresh, addMarketplace, removeMarketplace } = usePluginLibraryStore()
  const [view, setView] = useState<'discover' | 'installed'>('discover')
  const [source, setSource] = useState('all')
  const [category, setCategory] = useState('all')
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<Entry | null>(null)
  const [adding, setAdding] = useState('')
  const [addError, setAddError] = useState('')
  const [addBusy, setAddBusy] = useState(false)
  useEffect(() => { void refresh() }, [refresh])

  const loading = Object.values(catalogs).some(catalog => catalog.loading)
  const entries = useMemo<Entry[]>(() => marketplaces.filter(item => source === 'all' || item.id === source)
    .flatMap(item => (catalogs[item.id]?.marketplace?.plugins ?? []).map(listing => ({ marketplaceId: item.id, listing }))), [marketplaces, catalogs, source])
  const categories = useMemo(() => [...new Set(entries.map(entry => entry.listing.category).filter(Boolean))].sort().slice(0, 12), [entries])
  const needle = query.trim().toLocaleLowerCase()
  const isInstalled = (entry: Entry) => installed.find(item => item.key === pluginKey(entry.marketplaceId, entry.listing.name))
  const visible = entries.filter(entry => (category === 'all' || entry.listing.category === category)
    && (!needle || [entry.listing.name, entry.listing.description, entry.listing.author].some(value => value.toLocaleLowerCase().includes(needle))))
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const errors = marketplaces.flatMap(item => (catalogs[item.id]?.error ? [`${item.id}: ${catalogs[item.id].error}`] : []))
  const reset = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(0) }
  const add = async () => {
    setAddBusy(true); setAddError('')
    try { const id = await addMarketplace(adding); setAdding(''); setSource(id) } catch (error) { setAddError(error instanceof Error ? error.message : String(error)) }
    setAddBusy(false)
  }
  const openEntry = open && { ...open, listing: catalogs[open.marketplaceId]?.marketplace?.plugins.find(item => item.name === open.listing.name) ?? open.listing }
  const filtered = installed.filter(item => !needle || [item.name, item.description].some(value => value.toLocaleLowerCase().includes(needle)))

  return <section aria-label="Biblioteca de plugins" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Biblioteca" className="inline-flex rounded-lg border border-gray-200 p-0.5 dark:border-white/10">
        {([['discover', 'Descobrir'], ['installed', `Instalados · ${installed.length}`]] as const).map(([id, label]) => <button key={id} aria-pressed={view === id} onClick={() => setView(id)} className={`rounded-md px-3 py-1.5 text-sm ${view === id ? 'bg-lu-accent-soft text-gray-900 dark:text-white' : 'text-gray-500'}`}>{label}</button>)}
      </div>
      {view === 'discover' && <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Marketplace" style={{ width: 'auto' }} className={field} value={source} onChange={event => reset(setSource)(event.target.value)}>
          <option value="all">Todos os marketplaces</option>{marketplaces.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select>
        <button className={button} disabled={loading} onClick={() => void refresh(undefined, true)}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />Atualizar</button>
      </div>}
    </div>

    {view === 'discover' && <>
      {errors.map(message => <p key={message} role="alert" className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-700 dark:text-amber-300">Não foi possível carregar {message}</p>)}
      {loading && !entries.length && <p role="status" className="flex items-center gap-2 text-sm text-gray-500"><Loader2 size={15} className="animate-spin" />Carregando a biblioteca…</p>}
      {categories.length > 0 && <div role="group" aria-label="Categorias" className="flex flex-wrap gap-2">{['all', ...categories].map(name => <button key={name} aria-pressed={category === name} onClick={() => reset(setCategory)(name)} className={`rounded-full border px-3 py-1 text-xs ${category === name ? 'border-lu-accent-edge bg-lu-accent-soft' : 'border-gray-200 text-gray-500 dark:border-white/10'}`}>{name === 'all' ? 'Todos' : name}</button>)}</div>}
      {entries.length > 0 && <p role="status" className="text-xs text-gray-500">{visible.length} plugin(s)</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visible.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(entry => <Card key={`${entry.marketplaceId}:${entry.listing.name}`} entry={entry} installed={Boolean(isInstalled(entry))} onOpen={() => setOpen(entry)} />)}</div>
      {!loading && entries.length > 0 && !visible.length && <p className="py-4 text-sm text-gray-500">Nenhum plugin encontrado para esta busca.</p>}
      {pages > 1 && <nav aria-label="Páginas" className="flex items-center justify-center gap-3"><button className={button} disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={14} />Anterior</button><span className="text-sm">Página {current + 1} de {pages}</span><button className={button} disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Próxima<ChevronRight size={14} /></button></nav>}
      <details className="rounded-xl border border-gray-200 p-4 dark:border-white/10"><summary className="cursor-pointer text-sm font-medium">Marketplaces</summary>
        <div className="mt-3 space-y-3"><p className="text-xs text-gray-500">Um marketplace é um repositório público do GitHub com o arquivo .claude-plugin/marketplace.json. Plugins de terceiros executam código no seu PC: adicione só o que você confia.</p>
          <ul className="space-y-1 text-sm">{marketplaces.map(item => <li key={item.id} className="flex items-center justify-between gap-2"><span className="truncate">{item.id}{item.builtin && <span className="ml-2 text-xs text-gray-500">padrão</span>}</span>{!item.builtin && <button className="text-xs text-red-500 hover:underline" onClick={() => { removeMarketplace(item.id); if (source === item.id) setSource('all') }}>Remover</button>}</li>)}</ul>
          <div className="flex flex-wrap gap-2"><input className={`${field} flex-1`} aria-label="Adicionar marketplace" placeholder="dono/repositório ou endereço do GitHub" value={adding} onChange={event => setAdding(event.target.value)} /><button className={button} disabled={addBusy || !adding.trim()} onClick={() => void add()}>{addBusy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}Adicionar</button></div>
          {addError && <p role="alert" className="text-sm text-red-500">{addError}</p>}</div></details>
    </>}

    {view === 'installed' && <>
      {!filtered.length && <p className="py-4 text-sm text-gray-500">{installed.length ? 'Nenhum plugin instalado corresponde à busca.' : 'Nenhum plugin instalado. Abra a aba Descobrir e instale com um clique.'}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{filtered.map(item => <article key={item.key} className="flex min-w-0 flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-white/10 dark:bg-white/[0.02]" data-testid="installed-plugin-card">
        <button type="button" className="flex items-start gap-3 text-left" onClick={() => setOpen({ marketplaceId: item.marketplaceId, listing: { name: item.name, description: item.description, author: item.author, category: '', homepage: item.homepage, version: item.version, source: null, unsupported: '', skillDirs: [] } })} aria-label={`Abrir ${item.name}`}>
          <PluginThumb name={item.name} owner={item.marketplaceId.split('/')[0]} />
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{item.name}</span><span className="block truncate text-xs text-gray-500">{[`${item.skillIds.length} skill(s)`, item.commands.length > 0 && `${item.commands.length} /`, item.agentIds.length > 0 && `${item.agentIds.length} agente(s)`, item.serverIds.length > 0 && `${item.serverIds.length} MCP`].filter(Boolean).join(' · ')} · {item.marketplaceId}</span></span></button>
        <p className="line-clamp-2 text-sm text-gray-600 dark:text-gray-400">{item.description || 'Sem descrição.'}</p>
      </article>)}</div>
    </>}

    {openEntry && <PluginDialog key={`${openEntry.marketplaceId}:${openEntry.listing.name}`} entry={openEntry} installed={isInstalled(openEntry)} onClose={() => setOpen(null)} />}
  </section>
}
