import { ArrowUpCircle, Loader2 } from 'lucide-react'
import { availableEngine, pluginTarget, useComponentUpdateStore } from '../../stores/componentUpdateStore'
import { useMCPStore } from '../../stores/mcpStore'
import { useUIStore } from '../../stores/uiStore'

export function ComponentUpdateBadge() {
  const { engine, catalog, plugins, activity, progress } = useComponentUpdateStore()
  const servers = useMCPStore(s => s.servers)
  const installedTargets = servers.map(pluginTarget)
  const pending = Object.values(plugins).filter(plugin => plugin.available && (plugin.target.id === 'rea' ||
    installedTargets.some(target => target?.id === plugin.target.id && target.package === plugin.target.package && target.sourceKind === plugin.target.sourceKind)))
  const latestEngine = availableEngine(engine, catalog)
  const available = [
    ...(latestEngine ? [`BU Engine ${latestEngine.tag}`] : []),
    ...pending.map(plugin => `${plugin.target.name} ${plugin.latest}`),
  ]
  if (!activity && available.length === 0) return null
  const label = activity
    ? `${activity.phase === 'download' && progress !== 100 ? 'Baixando' : activity.phase === 'validate' || activity.phase === 'download' ? 'Validando' : 'Atualizando'} ${activity.name}${activity.phase === 'download' && progress !== null && progress < 100 ? ` · ${progress}%` : '…'}`
    : `Atualizações disponíveis para ${available.join(', ')}`
  return <button type="button" className="flex max-w-48 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-blue-600 hover:bg-blue-500/10 dark:text-blue-400"
    title={label} aria-label={label} onClick={() => useUIStore.getState().openSettingsAt({ tab: 'updates' })}>
    {activity ? <Loader2 size={17} className="shrink-0 motion-safe:animate-spin" /> : <ArrowUpCircle size={17} className="shrink-0" />}
    <span className="hidden truncate lg:inline">{activity ? label : available.length === 1 ? available[0] : `${available.length} atualizações de componentes`}</span>
  </button>
}
