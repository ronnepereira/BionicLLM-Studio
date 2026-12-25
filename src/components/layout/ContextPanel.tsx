import { useMemo } from 'react'
import { useChatStore } from '../../stores/chatStore'
import { useSendSizeStore } from '../../stores/sendSizeStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useSkillStore } from '../../stores/skillStore'
import { useActiveContextWindow } from '../../hooks/useActiveContextWindow'
import { computeContextFill } from '../../lib/token-usage'
import { estimateTokens } from '../../lib/context-compaction'
import { formatContextWindow } from '../../lib/formatters'
import { resolveCompactThreshold } from '../../lib/compact-trigger'
import { computeContextBreakdown, type ConfigGroupId, type SessionGroupId } from '../../lib/context-breakdown'
import { ContextDropdown } from '../chat/ContextDropdown'

const SESSION_LABEL: Record<SessionGroupId | 'reasoning', string> = {
  reasoning: 'Raciocínio', messages: 'Mensagens', files: 'Arquivos', shell: 'Shell', tools: 'Ferramentas',
}
const CONFIG_LABEL: Record<ConfigGroupId, string> = { skills: 'Skills', catalog: 'Catálogo de ferramentas', system: 'Sistema e instruções' }
const COLORS: Record<string, string> = {
  skills: 'bg-pink-400', catalog: 'bg-sky-400', system: 'bg-gray-400', messages: 'bg-amber-300', files: 'bg-emerald-400',
  shell: 'bg-violet-400', tools: 'bg-orange-400', reasoning: 'bg-yellow-200',
}
const fmt = (n: number) => formatContextWindow(n)
const pct = (n: number, of: number) => (of > 0 ? (n / of) * 100 : 0)
const pctText = (value: number) => (value > 0 && value < 0.1 ? '<0,1%' : `${value.toFixed(value < 10 && value > 0 ? 1 : 0).replace('.', ',')}%`)

/** Side tab "Contexto": what the context window is made of, like the OpenCode panel. */
export function ContextPanel() {
  const conversationId = useChatStore(s => s.activeConversationId)
  const conversation = useChatStore(s => s.conversations.find(c => c.id === s.activeConversationId))
  const sent = useSendSizeStore(s => (conversationId ? s.byConv[conversationId] : undefined))
  const ctx = useActiveContextWindow(0)
  const autoCompact = useSettingsStore(s => s.settings.autoCompact)
  const autoThreshold = useSettingsStore(s => s.settings.autoCompactThreshold)
  const skills = useSkillStore(s => s.skills)
  const messages = useMemo(() => conversation?.messages ?? [], [conversation?.messages])

  const windowTokens = ctx.sendWindow > 0 ? ctx.sendWindow : ctx.contextWindow
  const fill = computeContextFill(messages, sent ? { tokens: sent.tokens + sent.toolsTokens, atMessageCount: sent.atMessageCount } : undefined)
  const skillsTokens = useMemo(() => estimateTokens(skills.filter(s => s.enabled).map(s => s.instructions).join('\n')), [skills])
  const b = computeContextBreakdown({ messages, used: Math.min(fill.used, windowTokens || fill.used), window: windowTokens, toolsTokens: sent?.toolsTokens, skillsTokens })
  const mark = resolveCompactThreshold({ autoCompact, autoCompactThreshold: autoThreshold }, windowTokens, ctx.contextWindow > 0 ? ctx.contextWindow : windowTokens)
  const empty = messages.length === 0

  const used = [
    ...b.config.map(g => ({ id: g.id as string, label: CONFIG_LABEL[g.id], tokens: g.tokens })),
    ...b.session.map(g => ({ id: g.id as string, label: SESSION_LABEL[g.id], tokens: g.tokens })),
  ].filter(g => g.tokens > 0)
  const peak = Math.max(1, ...b.timeline.map(t => t.added))
  const timeline = b.timeline.slice(-40)

  return <div className="h-full min-h-0 overflow-y-auto p-4 text-sm text-gray-800 dark:text-gray-200" data-testid="context-panel">
    <div className="flex items-center gap-3">
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden className="shrink-0 -rotate-90">
        <circle cx="12" cy="12" r="9" fill="none" strokeWidth="3" className="stroke-gray-200 dark:stroke-white/10" />
        <circle cx="12" cy="12" r="9" fill="none" strokeWidth="3" strokeLinecap="round" className="stroke-pink-400" strokeDasharray={`${(Math.min(b.percent, 100) / 100) * 56.5} 56.5`} />
      </svg>
      <div className="min-w-0 text-base"><span className="font-semibold">{b.percent.toString().replace('.', ',')}%</span> <span className="text-gray-500">· {fmt(b.used)} / {windowTokens > 0 ? fmt(windowTokens) : '—'}</span></div>
    </div>
    {empty && <p className="mt-3 text-xs text-gray-500">Ainda não há mensagens nesta conversa. Os números aparecem depois da primeira resposta.</p>}
    <div className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-white/10" role="progressbar" aria-label="Contexto usado" aria-valuenow={Math.round(b.percent)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-pink-400" style={{ width: `${Math.min(b.percent, 100)}%` }} />
      {mark !== null && mark > 0.02 && mark < 0.98 && <span aria-hidden className="absolute bottom-0 top-0 w-px bg-gray-500" style={{ left: `${mark * 100}%` }} title="Compactação automática" />}
    </div>
    <p className="mt-1 text-[0.7rem] text-gray-500">{fill.source === 'estimate' ? 'Estimativa até o modelo informar o uso real.' : fill.source === 'built' ? 'Tamanho da última requisição enviada.' : 'Uso informado pelo modelo.'}</p>

    <h3 className="mt-5 mb-1.5 text-xs text-gray-500">Contexto usado</h3>
    <div className="flex h-9 w-full overflow-hidden rounded-md border border-gray-200 dark:border-white/10" role="img" aria-label="Divisão do contexto usado">
      {used.map(g => <div key={g.id} title={`${g.label}: ${fmt(g.tokens)}`} className={`${COLORS[g.id]} opacity-70`} style={{ width: `${pct(g.tokens, b.used)}%` }} />)}
    </div>
    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[0.7rem] text-gray-500">
      {used.map(g => <span key={g.id} className="flex items-center gap-1"><span className={`h-2 w-2 rounded-sm ${COLORS[g.id]}`} />{g.label}</span>)}
    </div>

    <h3 className="mt-5 mb-1.5 text-xs text-gray-500">Adicionados ao longo do tempo</h3>
    <div className="flex h-20 items-end gap-1 rounded-md border border-gray-200 p-2 dark:border-white/10" data-testid="context-timeline">
      {timeline.length === 0 && <span className="m-auto text-[0.7rem] text-gray-500">Sem respostas com uso informado ainda.</span>}
      {timeline.map(t => <div key={t.index} title={`#${t.index} · ${fmt(t.prompt)} no total · +${fmt(t.added)}`} className={`min-w-1 flex-1 rounded-sm ${t.index === 1 ? 'bg-gray-400' : 'bg-amber-300'} opacity-80`} style={{ height: `${Math.max(6, (t.added / peak) * 100)}%` }} />)}
    </div>
    {timeline.length > 0 && <div className="mt-1 flex justify-between text-[0.65rem] text-gray-500"><span>#{timeline[0].index} · {fmt(timeline[0].prompt)}</span><span>pico +{fmt(peak)}</span><span>#{timeline[timeline.length - 1].index} · {fmt(timeline[timeline.length - 1].prompt)}</span></div>}

    <Section title="Sessão" total={b.session.reduce((s, g) => s + g.tokens, 0)}>
      {[...b.session.map(g => ({ id: g.id as string, label: SESSION_LABEL[g.id], tokens: g.tokens, note: '' })),
        { id: 'reasoning', label: SESSION_LABEL.reasoning, tokens: b.reasoningTokens, note: 'não é reenviado' }].map(g => <Row key={g.id} color={COLORS[g.id]} label={g.label} tokens={g.tokens} of={b.used} note={g.note} />)}
    </Section>
    <Section title="Configuração e regras" total={b.config.reduce((s, g) => s + g.tokens, 0)}>
      {b.config.map(g => <Row key={g.id} color={COLORS[g.id]} label={CONFIG_LABEL[g.id]} tokens={g.tokens} of={b.used} note="" />)}
    </Section>

    <h3 className="mt-5 mb-1.5 text-xs text-gray-500">Janela de contexto</h3>
    <div className="rounded-md border border-gray-200 p-1 dark:border-white/10"><ContextDropdown variant="panel" /></div>
  </div>
}

function Section({ title, total, children }: { title: string; total: number; children: React.ReactNode }) {
  return <section className="mt-5">
    <div className="mb-1.5 flex items-center justify-between text-xs text-gray-500"><h3>{title}</h3><span>{fmt(total)}</span></div>
    <div className="divide-y divide-gray-200 rounded-md border border-gray-200 dark:divide-white/10 dark:border-white/10">{children}</div>
  </section>
}

function Row({ color, label, tokens, of, note }: { color: string; label: string; tokens: number; of: number; note: string }) {
  const share = pct(tokens, of)
  return <div className="flex items-center gap-2 px-2.5 py-1.5 text-[0.8rem]">
    <span className={`h-2 w-2 shrink-0 rounded-sm ${color}`} />
    <span className="min-w-0 flex-1 truncate">{label}{note && <span className="ml-1.5 text-[0.65rem] text-gray-500">{note}</span>}</span>
    <span className="hidden h-1 w-24 overflow-hidden rounded-full bg-gray-200 dark:bg-white/10 min-[420px]:block"><span className={`block h-full ${color}`} style={{ width: `${Math.min(share, 100)}%` }} /></span>
    <span className="w-12 text-right tabular-nums">{fmt(tokens)}</span>
    <span className="w-10 text-right text-gray-500 tabular-nums">{note ? '—' : pctText(share)}</span>
  </div>
}
