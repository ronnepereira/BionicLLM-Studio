import type { Natural } from './messaging'

/** O "digitando…" do Telegram dura 5 s; renovar a cada 4 s mantém o indicador contínuo. */
export const TYPING_RENEW_MS = 4000

/** Pausa antes de começar a "digitar" (tempo de leitura). O resto da espera é calculado no lado nativo. */
export function readWindowMs(level: Natural, random: () => number = Math.random): number {
  if (level === 'off') return 0
  return level === 'max' ? 1500 + random() * 2500 : 800 + random() * 1500
}

/**
 * Marca a mensagem como lida e mantém "digitando…" enquanto a IA gera a resposta.
 * Falhas do indicador nunca interrompem o atendimento. Devolve a função que encerra o indicador.
 */
export function startPresence(send: (kind: 'read' | 'typing') => Promise<void>, level: Natural, random: () => number = Math.random): () => void {
  if (level === 'off') return () => {}
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const fire = (kind: 'read' | 'typing') => { try { void Promise.resolve(send(kind)).catch(() => {}) } catch { /* o indicador nunca derruba o atendimento */ } }
  fire('read')
  const tick = () => {
    if (stopped) return
    fire('typing')
    timer = setTimeout(tick, TYPING_RENEW_MS)
  }
  timer = setTimeout(tick, readWindowMs(level, random))
  return () => { stopped = true; if (timer) clearTimeout(timer) }
}
