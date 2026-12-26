import { ArrowUp } from 'lucide-react'
import { availableEngine, pluginTarget, useComponentUpdateStore } from '../../stores/componentUpdateStore'
import { useMCPStore } from '../../stores/mcpStore'
import { useUIStore } from '../../stores/uiStore'

const RING_RADIUS = 10
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/** Texto do tooltip enquanto há uma atualização de componente em andamento. */
export function activityLabel(phase: string, name: string, progress: number | null): string {
  const downloading = phase === 'download' && (progress === null || progress < 100)
  const verb = downloading ? 'Baixando' : phase === 'validate' || phase === 'download' ? 'Validando' : 'Atualizando'
  return `${verb} ${name}${downloading && progress !== null ? ` · ${progress}%` : '…'}`
}

/**
 * Indicador discreto de atualização de componentes (BU Engine, plugins).
 * Só um ícone de 24 px: anel de progresso enquanto baixa/instala, seta com um
 * pontinho quando há atualização disponível. Os detalhes ficam no tooltip.
 */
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
    ? activityLabel(activity.phase, activity.name, progress)
    : `Atualizações disponíveis: ${available.join(', ')}`
  const determinate = Boolean(activity) && activity?.phase === 'download' && progress !== null && progress < 100
  const offset = determinate ? RING_LENGTH * (1 - Math.min(100, Math.max(0, progress ?? 0)) / 100) : RING_LENGTH * 0.72

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={() => useUIStore.getState().openSettingsAt({ tab: 'updates' })}
      className="group relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-blue-500/10 hover:text-blue-500 dark:text-gray-400 dark:hover:text-blue-400"
    >
      {activity ? (
        <svg viewBox="0 0 24 24" className={`absolute inset-0 text-blue-500 ${determinate ? '-rotate-90' : 'motion-safe:animate-spin'}`} aria-hidden="true">
          <circle cx="12" cy="12" r={RING_RADIUS} fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2" />
          <circle cx="12" cy="12" r={RING_RADIUS} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
            strokeDasharray={RING_LENGTH} strokeDashoffset={offset} className="transition-[stroke-dashoffset] duration-300" />
        </svg>
      ) : (
        <span aria-hidden="true" className="absolute right-[3px] top-[3px] h-1.5 w-1.5 rounded-full bg-blue-500 ring-2 ring-white dark:ring-[#1a1a1a]" />
      )}
      <ArrowUp size={12} strokeWidth={2.25} className={activity ? 'text-blue-500' : ''} aria-hidden="true" />
    </button>
  )
}
