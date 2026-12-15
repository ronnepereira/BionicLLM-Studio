/**
 * Erkennt einen Denkstrom, der sich nur noch wiederholt.
 *
 * Fall (Windows-Build, 14.12.2026): ein lokales Modell wiederholte im
 * Denkkanal denselben Absatz ohne Ende. Der Denktext wurde bei JEDEM Stück in
 * den Speicher geschrieben und der ganze, immer längere Text neu gezeichnet,
 * bis die Oberfläche stand und auch der Stopp-Knopf nicht mehr reagierte.
 *
 * Zwei Dinge schützen davor: das Malen des Denktextes wird wie der Antworttext
 * pro Bild zusammengefasst (hooks/codex/live-paint), und dieser Wächter bricht
 * den Zug ab, wenn der Denktext sich im Kreis dreht oder absurd lang wird.
 *
 * Er rechnet nur, wenn der Text seit der letzten Prüfung um `step` Zeichen
 * gewachsen ist, damit die Prüfung selbst nie zum Engpass wird.
 */

export interface RunawayOptions {
  /** Länge, ab der ein Denktext nie mehr plausibel ist. */
  maxChars?: number
  /** Länge des Endstücks, das als Muster dient. */
  probe?: number
  /** Wie weit zurück nach dem Muster gesucht wird. */
  window?: number
  /** Wie oft das Muster im Fenster vorkommen muss. */
  repeats?: number
  /** Prüfung erst nach so vielen neuen Zeichen. */
  step?: number
}

export interface RunawayGuard {
  /** `true`, sobald der Denktext sich wiederholt oder zu lang ist. */
  check: (full: string) => boolean
}

export function createRunawayGuard(options: RunawayOptions = {}): RunawayGuard {
  const maxChars = options.maxChars ?? 120_000
  const probe = options.probe ?? 200
  const window = options.window ?? 12_000
  const repeats = options.repeats ?? 5
  const step = options.step ?? 1_000
  let checkedAt = 0
  let tripped = false

  const check = (full: string): boolean => {
    if (tripped) return true
    if (full.length < checkedAt) checkedAt = 0
    if (full.length - checkedAt < step) return false
    checkedAt = full.length
    if (full.length > maxChars) return (tripped = true)
    if (full.length < probe * repeats) return false
    const pattern = full.slice(-probe)
    if (!pattern.trim()) return false
    const region = full.slice(-window)
    let count = 0
    for (let at = region.indexOf(pattern); at !== -1; at = region.indexOf(pattern, at + pattern.length)) {
      if (++count >= repeats) return (tripped = true)
    }
    return false
  }
  return { check }
}

/** Was der Lauf statt einer Antwort zeigt, wenn der Wächter anschlägt. */
export const RUNAWAY_NOTE = 'The model got stuck repeating its own thinking, so the run was stopped. Send "continue" to try again, or switch to a model without Think ON.'
