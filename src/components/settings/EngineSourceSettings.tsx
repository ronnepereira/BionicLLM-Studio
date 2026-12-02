import { useEffect, useState } from 'react'
import { backendCall } from '../../api/backend'
import { useUiText } from '../../lib/ui-text'
import { useSettingsStore } from '../../stores/settingsStore'
import { activateEngine, availableEngine, checkEngine, refreshEngineStatus, stageEngine, useComponentUpdateStore, type PackageCatalog } from '../../stores/componentUpdateStore'
export function EngineSourceSettings() {
  const text = useUiText()
  const { engine: status, catalog: latest, activity, candidate, progress, error } = useComponentUpdateStore()
  const automatic = useSettingsStore(s => s.settings.engineAutoUpdate === true)
  const [tag, setTag] = useState('b9949')
  const [catalog, setCatalog] = useState<PackageCatalog | null>(null)
  const [backend, setBackend] = useState('vulkan')
  const [sourceBackend, setSourceBackend] = useState('vulkan')
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => { void refreshEngineStatus().then(result => { if (result.active?.backend) setBackend(result.active.backend) }).catch(() => {}) }, [])
  const busy = checking || !!activity
  const packages = async (requestedTag: string | null) => {
    setChecking(true)
    try {
      const result = requestedTag ? await backendCall<PackageCatalog>('engine_package_catalog', { tag: requestedTag }) : await checkEngine()
      setCatalog(result); setTag(result.tag)
      setBackend(current => result.options.some(option => option.backend === current) ? current : result.options[0]?.backend || '')
      setMessage(text('Official packages available for {v0}.', { v0: result.tag }))
    } catch (error) { setCatalog(null); setMessage(String(error)) }
    finally { setChecking(false) }
  }
  const activate = async (rollback: boolean) => {
    setMessage('')
    if (await activateEngine(rollback)) setMessage(text('Engine version selected. It will load on the next local request.'))
  }
  const selected = catalog?.tag === tag ? catalog.options.find(option => option.backend === backend) : undefined
  return <div className="space-y-3 t-body">
    <p className="text-gray-500">{text('Official llama.cpp packages: download and extract without compiling. The current engine remains available until activation.')}</p>
    <p>{text('Installed: {v0} · {v1}', { v0: status?.active?.tag || status?.bundledTag || 'b9949', v1: [(status?.active?.commit || status?.bundledCommit || '').slice(0, 12), status?.active?.backend.toUpperCase()].filter(Boolean).join(' · ') })}</p>
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={automatic} onChange={e => useSettingsStore.getState().updateSettings({ engineAutoUpdate: e.target.checked })} />
      Instalar automaticamente atualizações do BU Engine com a mesma aceleração
    </label>
    {availableEngine(status, latest) && <p role="status">Nova versão do BU Engine: {latest?.tag}</p>}
    <div className="flex flex-wrap gap-2 items-end">
      <label>{text('Official source tag')}<input disabled={busy} className="lu-control block w-28" value={tag} pattern="b[0-9]+" onChange={e => setTag(e.target.value)} /></label>
      <button className="lu-control" disabled={busy} onClick={() => { void packages(null) }}>{text('Check latest version')}</button>
      <button className="lu-control" disabled={busy || !/^b\d+$/.test(tag)} onClick={() => { void packages(tag) }}>{text('Find packages for this version')}</button>
    </div>
    {catalog?.tag === tag && <div className="flex flex-wrap gap-2 items-end">
      <label>{text('Acceleration')}<select disabled={busy} className="lu-control block" value={backend} onChange={e => setBackend(e.target.value)}>{catalog.options.map(option => <option key={option.backend} value={option.backend}>{option.label} · {(option.bytes / 1048576).toFixed(0)} MB</option>)}</select></label>
      <button disabled={busy || !selected} className="lu-primary" onClick={async () => {
        setMessage('')
        if (await stageEngine(tag, backend)) setMessage(text('Download, SHA-256 and health check passed. Ready to activate.'))
      }}>{text('Download official package')}</button>
    </div>}
    <p className="t-micro text-gray-500">{text('CUDA is for NVIDIA GPUs and requires a compatible driver. Its download includes the matching CUDA runtime libraries; no CUDA Toolkit is needed for ready-made packages.')}</p>
    <details>
      <summary className="cursor-pointer text-gray-500">{text('Advanced: build from source')}</summary>
      <div className="mt-3 space-y-3">
        <p className="t-micro text-gray-500">{text('Source builds require Git, CMake and Visual Studio C++ Build Tools. Vulkan also requires the Vulkan SDK; CUDA requires the CUDA Toolkit.')}</p>
        <div className="flex flex-wrap gap-2 items-end">
          <label>{text('Build acceleration')}<select disabled={busy} className="lu-control block" value={sourceBackend} onChange={e => setSourceBackend(e.target.value)}><option value="vulkan">Vulkan</option><option value="cuda">CUDA (NVIDIA)</option><option value="cpu">CPU</option></select></label>
          <button disabled={busy || !/^b\d+$/.test(tag)} className="lu-control" onClick={async () => {
            setMessage('')
            if (await stageEngine(tag, sourceBackend, true)) setMessage(text('Build and health check passed. Ready to activate.'))
          }}>{text('Build from source')}</button>
        </div>
      </div>
    </details>
    <div className="flex flex-wrap gap-2">
      {candidate && <button className="lu-primary" disabled={busy} onClick={() => { void activate(false) }}>{text('Activate {v0}', { v0: `${candidate.tag} · ${candidate.backend.toUpperCase()}` })}</button>}
      <button className="lu-control" disabled={busy || !status?.active} onClick={() => { void activate(true) }}>{text('Return to previous engine')}</button>
    </div>
    {activity?.name === 'BU Engine' && <div role="status">
      <progress className="w-full" max={100} value={progress === 100 ? undefined : progress ?? undefined} aria-label="Progresso do BU Engine" />
      {activity.phase === 'build' ? 'Compilando o motor…' : activity.phase === 'activate' ? 'Ativando o motor…' : progress === 100 ? 'Validando pacote…' : `Baixando pacote…${progress === null ? '' : ` ${progress}%`}`}
    </div>}
    {(message || error) && <p role="status" className="t-micro break-words">{message || error}</p>}
  </div>
}
