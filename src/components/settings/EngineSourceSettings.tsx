import { useEffect, useState } from 'react'
import { formatBytes } from '../../lib/formatters'
import { useSettingsStore } from '../../stores/settingsStore'
import { availableEngine, checkEngine, installEngineUpdate, refreshEngineStatus, rollbackEngine, useComponentUpdateStore } from '../../stores/componentUpdateStore'

export function EngineSourceSettings() {
  const { engine, catalog, activity, manualEnginePending, progress, error } = useComponentUpdateStore()
  const automatic = useSettingsStore(s => s.settings.engineAutoUpdate === true)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [selection, setSelection] = useState<{ tag: string; backend: string } | null>(null)
  useEffect(() => { void refreshEngineStatus().catch(() => {}) }, [])

  const available = availableEngine(engine, catalog)
  const installedTag = engine?.active?.tag ?? engine?.bundledTag
  const packages = available ?? (catalog?.tag === installedTag ? catalog : null)
  const currentBackend = engine?.active?.backend ?? 'vulkan'
  const matchingPackage = packages?.options.find(option => option.backend === currentBackend)
  const selectedPackage = packages?.options.find(option => selection?.tag === packages.tag && option.backend === selection.backend) ?? matchingPackage
  const canInstall = !!selectedPackage && (!!available || selectedPackage.backend !== currentBackend)
  const busy = checking || !!activity || manualEnginePending

  return <div className="space-y-3 t-body">
    {engine && <p>Versão instalada: {installedTag} · {currentBackend.toUpperCase()}</p>}
    {available ? <p role="status">Nova versão disponível: {available.tag}</p>
      : catalog && engine && <p role="status">O BU Engine está atualizado.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button className="lu-control" disabled={busy} onClick={async () => {
        setChecking(true)
        setCheckError('')
        try { await checkEngine() } catch (err) { setCheckError(String(err)) } finally { setChecking(false) }
      }}>{checking ? 'Verificando…' : 'Verificar atualizações'}</button>
      {packages && (
        <label className="flex flex-wrap items-center gap-1">
          Escolher aceleração
          <select className="lu-control" disabled={busy} value={selectedPackage?.backend ?? ''} onChange={event => setSelection({ tag: packages.tag, backend: event.target.value })}>
            <option value="" disabled>Selecione</option>
            {packages.options.map(option => <option key={option.backend} value={option.backend}>{option.label}</option>)}
          </select>
        </label>
      )}
      {packages && <button className="lu-primary" disabled={busy || !canInstall} onClick={() => {
        if (!selectedPackage || !canInstall) return
        setCheckError('')
        void installEngineUpdate(packages.tag, selectedPackage.backend)
      }}>Baixar e usar{canInstall && selectedPackage ? ` · ${formatBytes(selectedPackage.bytes)}` : ''}</button>}
    </div>
    {activity?.name === 'BU Engine' && <div role="status">
      <progress className="w-full" max={100} value={progress === 100 ? undefined : progress ?? undefined} aria-label="Progresso do BU Engine" />
      {activity.phase === 'activate' ? 'Ativando atualização…' : progress === 100 ? 'Validando pacote…' : `Baixando atualização…${progress === null ? '' : ` ${progress}%`}`}
    </div>}
    {manualEnginePending && <p role="status">Download concluído. A atualização será ativada quando as tarefas terminarem.</p>}
    {engine?.rollback && <button type="button" className="lu-control lu-control--outline" disabled={busy} onClick={() => { setCheckError(''); rollbackEngine() }}>
      Voltar para o motor original do app · {engine.rollback.tag} · {engine.rollback.backend.toUpperCase()}
    </button>}
    {engine?.active && <p className="text-xs text-gray-500 dark:text-gray-400">Só a versão em uso fica no disco. Para usar outra versão, baixe-a de novo.</p>}
    {(checkError || error) && <p role="alert" className="break-words">{checkError || error}</p>}
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={automatic} onChange={event => useSettingsStore.getState().updateSettings({ engineAutoUpdate: event.target.checked })} />
      Instalar automaticamente atualizações do BU Engine com a mesma aceleração
    </label>
  </div>
}
