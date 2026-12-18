import { useMemo } from 'react'
import { useUiText } from '../../lib/ui-text'
import { useSettingsStore } from '../../stores/settingsStore'
import { useModelStore } from '../../stores/modelStore'
import { MAX_FALLBACK_MODELS, normalizeFallbackChain } from '../../lib/model-fallback'
import { displayModelName } from '../../api/providers/registry'

/**
 * 4.0.25: up to five models a chat moves on to, in order, when the chosen one
 * answers HTTP 429 (too many requests). The walk itself lives in
 * lib/model-fallback.ts; this only edits the list.
 */
export function ModelFallbackSettings() {
  const uiText = useUiText()
  // Select the stored value as it is: a selector that builds a new array on
  // every call makes zustand re-render forever (React error #185).
  const stored = useSettingsStore((s) => s.settings.modelFallbackChain)
  const saved = useMemo(() => normalizeFallbackChain(stored), [stored])
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const models = useModelStore((s) => s.models)
  const textModels = models.filter((m) => m.type === 'text')

  const setSlot = (index: number, value: string) => {
    const next = [...saved]
    if (value) next[index] = value
    else next.splice(index, 1)
    updateSettings({ modelFallbackChain: normalizeFallbackChain(next) })
  }

  // One select per saved model, plus one empty select while there is room.
  const slots = saved.length < MAX_FALLBACK_MODELS ? [...saved, ''] : saved

  return (
    <>
      <div className="text-[0.6rem] text-gray-500 leading-relaxed pb-1.5">
        {uiText('When the chosen model answers 429 (too many requests), the same message goes to the next model of this list. Up to 5, tried in order. It only switches before the answer starts.')}
      </div>
      <div className="space-y-1.5">
        {slots.map((value, index) => (
          <div key={index} className="flex items-center justify-between gap-2">
            <span className="text-[0.7rem] text-gray-700 dark:text-gray-400 shrink-0">{uiText('Fallback model {n}', { n: index + 1 })}</span>
            <select
              aria-label={uiText('Fallback model {n}', { n: index + 1 })}
              value={value}
              onChange={(e) => setSlot(index, e.target.value)}
              className="min-w-0 max-w-[60%] px-1.5 py-0.5 rounded bg-transparent border border-white/8 text-[0.65rem] text-gray-300 focus:outline-none focus:border-white/20"
            >
              <option value="">{value ? uiText('Remove') : uiText('None')}</option>
              {value && !textModels.some((m) => m.name === value) && <option value={value}>{displayModelName(value)}</option>}
              {textModels.map((m) => (
                <option key={m.name} value={m.name}>{displayModelName(m.name)}</option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </>
  )
}
