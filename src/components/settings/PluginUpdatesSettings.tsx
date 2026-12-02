import { useState } from 'react'
import { useMCPStore } from '../../stores/mcpStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { checkPlugin, pluginTarget, REA_TARGET, updatePlugin, useComponentUpdateStore } from '../../stores/componentUpdateStore'

export function PluginUpdatesSettings() {
  const servers = useMCPStore(s => s.servers)
  const { plugins, activity, progress, error } = useComponentUpdateStore()
  const [checking, setChecking] = useState<string | null>(null)
  const [feedback, setFeedback] = useState('')
  const automatic = useSettingsStore(s => s.settings.pluginAutoUpdate === true)
  const managedAutomatic = useSettingsStore(s => s.settings.managedPluginsAutoUpdate === true)
  const targets = [REA_TARGET, ...servers.map(pluginTarget).filter(target => target !== undefined)]
  return <div className="space-y-3 t-body">
    <p className="text-gray-500">Os pacotes vêm do npm ou PyPI e passam por verificação de integridade e teste MCP.</p>
    <label className="flex gap-2 items-center"><input type="checkbox" checked={automatic} onChange={e => useSettingsStore.getState().updateSettings({ pluginAutoUpdate: e.target.checked })} />Instalar atualizações do REA automaticamente</label>
    <label className="flex gap-2 items-center"><input type="checkbox" checked={managedAutomatic} onChange={e => useSettingsStore.getState().updateSettings({ managedPluginsAutoUpdate: e.target.checked })} />Instalar atualizações de plugins MCP gerenciados automaticamente</label>
    {targets.map(target => {
      const saved = plugins[target.id]
      const status = saved?.target.package === target.package && saved.target.sourceKind === target.sourceKind ? saved : undefined
      return <div key={target.id} className="space-y-1 border-t border-gray-200 dark:border-white/10 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{target.name} {status?.installed}</span>
          <button disabled={!!activity || !!checking} className="lu-control" onClick={async () => {
            setChecking(target.id)
            setFeedback('')
            try { await checkPlugin(target) } catch (err) { setFeedback(String(err)) } finally { setChecking(null) }
          }}>{checking === target.id ? 'Verificando…' : 'Verificar atualizações'}</button>
        </div>
        {status && <div className="flex flex-wrap items-center gap-2">
          <span>{status.available ? `Nova versão: ${status.latest}` : status.installed ? 'Versão verificada.' : `Disponível na fonte: ${status.latest}`}</span>
          {(status.available || !status.installed) && <button className="lu-primary" disabled={!!activity || !!checking} onClick={() => { setFeedback(''); void updatePlugin(status) }}>{status.installed ? 'Baixar e atualizar' : 'Instalar pacote verificado'}</button>}
        </div>}
        {activity?.name === target.name && <div role="status">
          <progress className="w-full" max={100} value={activity.phase === 'download' && progress !== 100 ? progress ?? undefined : undefined} aria-label={`Progresso de ${target.name}`} />
          {activity.phase === 'download' ? progress === 100 ? 'Verificando pacote…' : `Baixando pacote…${progress === null ? '' : ` ${progress}%`}` : activity.phase === 'validate' ? 'Testando o plugin…' : 'Ativando o plugin…'}
        </div>}
      </div>
    })}
    {servers.map(server => <label key={server.id} className="block t-micro">{server.name} · Pacote oficial
      <input className="lu-control w-full" disabled={!!activity} value={server.sourcePackage ?? pluginTarget(server)?.package ?? ''} onChange={e => useMCPStore.getState().updateServer(server.id, { sourcePackage: e.target.value })} />
    </label>)}
    {(feedback || error) && <p role="status" className="t-micro break-words">{feedback || error}</p>}
  </div>
}
