/**
 * Mantém os comandos "/" dos plugins instalados no registro do chat.
 * Importado uma vez na inicialização (AppShell), para que valham mesmo antes
 * de alguém abrir a Biblioteca.
 */
import { AGENT_COMMANDS, setExtraAgentCommands, type AgentCommand } from './agent-commands'
import { commandSlug, expandCommandBody } from './plugin-package'
import { usePluginLibraryStore, type InstalledPlugin } from '../stores/pluginLibraryStore'

/**
 * Um comando por arquivo. O nome simples vai para quem foi instalado primeiro;
 * em caso de conflito o seguinte vira `plugin-comando`, e se ainda assim
 * colidir, é ignorado. Os comandos nativos nunca são trocados.
 */
export function buildPluginCommands(installed: InstalledPlugin[]): AgentCommand[] {
  const taken = new Set([...AGENT_COMMANDS.map(command => command.name), 'skill'])
  const out: AgentCommand[] = []
  for (const plugin of [...installed].sort((a, b) => a.installedAt - b.installedAt)) {
    for (const item of plugin.commands) {
      const plain = commandSlug(item.name)
      const prefixed = commandSlug(`${plugin.name}-${item.name}`)
      const name = [plain, prefixed].find(candidate => candidate && !taken.has(candidate))
      if (!name) continue
      taken.add(name)
      out.push({
        name,
        summary: `${item.summary} · ${plugin.name}`.slice(0, 200),
        argHint: item.argHint || undefined,
        // Disponível no chat e no agente: o comando é só um texto de pedido.
        scope: 'chat',
        build: args => expandCommandBody(item.body, args),
      })
    }
  }
  return out
}

export function syncPluginCommands(): void {
  setExtraAgentCommands(buildPluginCommands(usePluginLibraryStore.getState().installed))
}

usePluginLibraryStore.subscribe((state, previous) => { if (state.installed !== previous.installed) syncPluginCommands() })
syncPluginCommands()
