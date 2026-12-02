import { useEffect, useState } from 'react'
import { formatBytes } from '../../lib/formatters'
import { useSettingsStore } from '../../stores/settingsStore'
import { availableEngine, checkEngine, installEngineUpdate, refreshEngineStatus, useComponentUpdateStore } from '../../stores/componentUpdateStore'

export function EngineSourceSettings() {
  const { engine, catalog, activity, manualEnginePending, progress, error } = useComponentUpdateStore()
  const automatic = useSettingsStore(s => s.settings.engineAutoUpdate === true)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [selection, setSelection] = useState<{ tag: string; backend: string } | null>(null)
  useEffect(() => { void refreshEngineStatus().catch(() => {}) }, [])

  const available = availableEngine(engine, catalog)
  const currentBackend = engine?.active?.backend ?? 'vulkan'
  const matchingPackage = available?.options.find(option => option.backend === currentBackend)
  const selectedPackage = matchingPackage ?? available?.options.find(option => selection?.tag === available.tag && option.backend === selection.backend)
  const busy = checking || !!activity || manualEnginePending

  return <div className="space-y-3 t-body">
    {engine && <p>Versão instalada: {engine.active?.tag ?? engine.bundledTag} · {currentBackend.toUpperCase()}</p>}
    {available ? <p role="status">Nova versão disponível: {available.tag}</p>
      : catalog && engine && <p role="status">O BU Engine está atualizado.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button className="lu-control" disabled={busy} onClick={async () => {
        setChecking(true)
        setCheckError('')
        try { await checkEngine() } catch (err) { setCheckError(String(err)) } finally { setChecking(false) }
      }}>{checking ? 'Verificando…' : 'Verificar atualizações'}</button>
      {available && !matchingPackage && (
        <label className="flex flex-wrap items-center gap-1">
          Escolher aceleração
          <select className="lu-control" disabled={busy} value={selectedPackage?.backend ?? ''} onChange={event => setSelection({ tag: available.tag, backend: event.target.value })}>
            <option value="">Selecione</option>
            {available.options.map(option => <option key={option.backend} value={option.backend}>{option.label}</option>)}
          </select>
        </label>
      )}
      {available && <button className="lu-primary" disabled={busy || !selectedPackage} onClick={() => {
        if (!selectedPackage) return
        setCheckError('')
        void installEngineUpdate(available.tag, selectedPackage.backend)
      }}>Baixar e usar{selectedPackage ? ` · ${formatBytes(selectedPackage.bytes)}` : ''}</button>}
    </div>
    {activity?.name === 'BU Engine' && <div role="status">
      <progress className="w-full" max={100} value={progress === 100 ? undefined : progress ?? undefined} aria-label="Progresso do BU Engine" />
      {activity.phase === 'activate' ? 'Ativando atualização…' : progress === 100 ? 'Validando pacote…' : `Baixando atualização…${progress === null ? '' : ` ${progress}%`}`}
    </div>}
    {manualEnginePending && <p role="status">Download concluído. A atualização será ativada quando as tarefas terminarem.</p>}
    {(checkError || error) && <p role="alert" className="break-words">{checkError || error}</p>}
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={automatic} onChange={event => useSettingsStore.getState().updateSettings({ engineAutoUpdate: event.target.checked })} />
      Instalar automaticamente atualizações do BU Engine com a mesma aceleração
    </label>
  </div>
}
