import { describe, expect, it } from 'vitest'
import { cleanPath, commandSlug, expandCommandBody, fillHeaders, isRemoteUrl, githubFromUrl, parseAgentMarkdown, parseCommandMarkdown, parseMarketplace, parseMcpServers, parseRepoInput, planFromTree, pluginServerId, skillDescription, splitFrontMatter } from '../plugin-package'

const origin = { owner: 'anthropics', repo: 'claude-plugins-official', ref: 'main' }

describe('parseMarketplace', () => {
  const raw = {
    name: 'oficial', owner: { name: 'Anthropic' },
    plugins: [
      { name: 'code-review', description: 'Revisa código', author: { name: 'Anthropic' }, category: 'development', source: './plugins/code-review', homepage: 'https://example.com/x' },
      { name: 'externo', source: { source: 'url', url: 'https://github.com/acme/tool.git', sha: 'abc123' } },
      { name: 'subdir', source: { source: 'git-subdir', url: 'https://github.com/acme/mono.git', path: 'plugins/x', ref: 'v1' } },
      { name: 'gitlab', source: { source: 'url', url: 'https://gitlab.com/a/b.git' } },
      { name: 'cmd', source: { source: 'command', command: 'x' } },
      { name: 'fuga', source: './../segredo' },
      { name: 'skills-only', source: './', skills: ['./skills/xlsx', './skills/../x'] },
      { name: 'repetido', source: './a' }, { name: 'repetido', source: './b' },
      { name: '../ruim', source: './a' }, 'lixo', null,
    ],
  }
  const result = parseMarketplace(raw, origin)
  const by = (name: string) => result.plugins.find(plugin => plugin.name === name)!

  it('resolve origens relativas no repositório do marketplace', () => {
    expect(by('code-review').source).toEqual({ ...origin, path: 'plugins/code-review' })
    expect(by('skills-only').source).toEqual({ ...origin, path: '' })
  })
  it('aceita repositórios do GitHub com sha ou ref', () => {
    expect(by('externo').source).toEqual({ owner: 'acme', repo: 'tool', ref: 'abc123', path: '' })
    expect(by('subdir').source).toEqual({ owner: 'acme', repo: 'mono', ref: 'v1', path: 'plugins/x' })
  })
  it('diz o motivo quando não sabe baixar', () => {
    expect(by('gitlab').source).toBeNull()
    expect(by('gitlab').unsupported).toMatch(/github\.com/)
    expect(by('cmd').source).toBeNull()
    expect(by('fuga').source).toBeNull()
  })
  it('descarta entradas inválidas e repetidas, e limpa as pastas de skills', () => {
    expect(result.plugins.map(plugin => plugin.name)).not.toContain('../ruim')
    expect(result.plugins.filter(plugin => plugin.name === 'repetido')).toHaveLength(1)
    expect(by('skills-only').skillDirs).toEqual(['skills/xlsx'])
    expect(by('code-review').homepage).toBe('https://example.com/x')
  })
  it('rejeita um arquivo que não é marketplace', () => {
    expect(() => parseMarketplace({}, origin)).toThrow()
    expect(() => parseMarketplace(null, origin)).toThrow()
  })
})

describe('endereços', () => {
  it('lê github.com e rejeita o resto', () => {
    expect(githubFromUrl('https://github.com/a/b.git')).toEqual({ owner: 'a', repo: 'b' })
    expect(githubFromUrl('git@github.com:a/b.git')).toEqual({ owner: 'a', repo: 'b' })
    expect(githubFromUrl('https://gitlab.com/a/b')).toBeNull()
    expect(githubFromUrl('https://github.com.evil.com/a/b')).toBeNull()
    expect(parseRepoInput('anthropics/skills')).toEqual({ owner: 'anthropics', repo: 'skills' })
    expect(parseRepoInput('https://github.com/anthropics/skills')).toEqual({ owner: 'anthropics', repo: 'skills' })
    expect(parseRepoInput('skills')).toBeNull()
  })
  it('cleanPath não deixa sair da raiz', () => {
    expect(cleanPath('./a//b/')).toBe('a/b')
    expect(cleanPath('a/../b')).toBeNull()
    expect(cleanPath('a\\b')).toBeNull()
    expect(cleanPath('')).toBe('')
  })
})

describe('planFromTree', () => {
  const blob = (path: string) => ({ path, type: 'blob' })
  const tree = [
    'plugins/x/skills/a/SKILL.md', 'plugins/x/skills/a/references/r.md', 'plugins/x/skills/b/SKILL.md', 'plugins/x/skills/c/outro.md',
    'plugins/x/commands/rev.md', 'plugins/x/commands/sub/n.md', 'plugins/x/agents/rv.md', 'plugins/x/hooks/hooks.json',
    'plugins/x/.mcp.json', 'plugins/x/.claude-plugin/plugin.json', 'plugins/y/skills/z/SKILL.md', 'skills/raiz/SKILL.md',
  ].map(blob)
  it('só olha dentro da pasta do plugin', () => {
    const plan = planFromTree(tree, 'plugins/x')
    expect(plan.skills.map(skill => skill.name)).toEqual(['a', 'b'])
    expect(plan.commands).toEqual([{ name: 'rev', path: 'plugins/x/commands/rev.md' }])
    expect(plan.agents).toEqual([{ name: 'rv', path: 'plugins/x/agents/rv.md' }])
    expect(plan.hasHooks).toBe(true)
    expect(plan.mcpPath).toBe('plugins/x/.mcp.json')
    expect(plan.manifestPath).toBe('plugins/x/.claude-plugin/plugin.json')
  })
  it('funciona na raiz e com a lista de skills do marketplace', () => {
    expect(planFromTree(tree, '').skills.map(skill => skill.path)).toEqual(['skills/raiz/SKILL.md'])
    expect(planFromTree(tree, 'plugins/y', ['skills/z']).skills).toHaveLength(1)
    expect(planFromTree([], 'plugins/x')).toMatchObject({ skills: [], mcpPath: null, hasHooks: false })
  })
})

describe('parseMcpServers', () => {
  const servers = parseMcpServers({ mcpServers: {
    ctx: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] },
    py: { command: 'uvx', args: ['mcp-x'], env: { API_KEY: '${API_KEY}', MODE: 'fast' } },
    discord: { command: 'bun', args: ['run', '${CLAUDE_PLUGIN_ROOT}/x'] },
    local: { command: 'npx', args: ['${CLAUDE_PLUGIN_ROOT}/srv.js'] },
    remote: { type: 'http', url: 'https://mcp.example.com' },
    'nome ruim!': { command: 'npx' },
  } })
  const by = (name: string) => servers.find(server => server.name === name)!
  it('aceita só npx e uvx sem arquivos do plugin', () => {
    expect(by('ctx')).toMatchObject({ command: 'npx', unsupported: '' })
    expect(by('py')).toMatchObject({ command: 'uvx', unsupported: '', envInputs: ['API_KEY'], env: { MODE: 'fast' } })
    expect(by('discord').unsupported).toMatch(/bun/)
    expect(by('local').unsupported).toMatch(/arquivos do plugin/)
    expect(by('remote')).toMatchObject({ url: 'https://mcp.example.com', unsupported: '' })
    expect(servers.map(server => server.name)).not.toContain('nome ruim!')
  })
  it('aceita o formato sem a chave mcpServers e entrada inválida', () => {
    expect(parseMcpServers({ a: { command: 'npx', args: ['x'] } })).toHaveLength(1)
    expect(parseMcpServers(null)).toEqual([])
  })
})

describe('detalhes', () => {
  it('descrição do front matter e id do servidor', () => {
    expect(skillDescription('---\nname: x\ndescription: "Faz coisas"\n---\ncorpo')).toBe('Faz coisas')
    expect(skillDescription('sem front matter')).toBe('')
    expect(pluginServerId('Meu Plugin', 'srv.1')).toBe('plugin-meu-plugin-srv-1')
  })
})

describe('comandos e agentes do plugin', () => {
  it('separa o front matter do corpo', () => {
    expect(splitFrontMatter('---\ndescription: "Revisa"\nargument-hint: [arquivo]\n---\nCorpo')).toEqual({ data: { description: 'Revisa', 'argument-hint': '[arquivo]' }, body: 'Corpo' })
    expect(splitFrontMatter('só corpo')).toEqual({ data: {}, body: 'só corpo' })
  })
  it('comando: nome, resumo e dica de argumento', () => {
    const result = parseCommandMarkdown('Code Review', '---\ndescription: Revisa o código\nargument-hint: [arquivo]\n---\nRevise $ARGUMENTS')
    expect(result).toEqual({ command: { name: 'code-review', summary: 'Revisa o código', argHint: '[arquivo]', body: 'Revise $ARGUMENTS' } })
    expect(parseCommandMarkdown('x', 'Primeira linha\nresto')).toMatchObject({ command: { summary: 'Primeira linha' } })
  })
  it('comando: recusa o que o app não executa com segurança', () => {
    expect(parseCommandMarkdown('x', 'Veja: !`git status`')).toEqual({ skipped: 'executa comandos do sistema antes do prompt' })
    expect(parseCommandMarkdown('x', '---\ndescription: a\n---\n')).toEqual({ skipped: 'vazio' })
    expect(parseCommandMarkdown('x', 'a'.repeat(17_000))).toEqual({ skipped: 'grande demais' })
    expect(parseCommandMarkdown('123', 'texto')).toEqual({ skipped: 'nome inválido' })
  })
  it('expande $ARGUMENTS e $1', () => {
    expect(expandCommandBody('Faça $ARGUMENTS agora', 'a b')).toBe('Faça a b agora')
    expect(expandCommandBody('Arquivo $1, motivo $2.', 'x.ts lento')).toBe('Arquivo x.ts, motivo lento.')
    expect(expandCommandBody('Sem marcador', 'extra')).toBe('Sem marcador\n\nArguments: extra')
    expect(expandCommandBody('Sem marcador', '')).toBe('Sem marcador')
  })
  it('nome de comando seguro', () => {
    expect(commandSlug('Meu_Cmd.v2')).toBe('meu_cmd-v2')
    expect(commandSlug('---')).toBeNull()
  })
  it('agente: nome vem do front matter e o corpo vira instruções', () => {
    expect(parseAgentMarkdown('rv', '---\nname: Revisor\ndescription: x\nmodel: sonnet\n---\nVocê revisa código.')).toEqual({ agent: { name: 'Revisor', instructions: 'Você revisa código.' } })
    expect(parseAgentMarkdown('rv', 'Instruções')).toEqual({ agent: { name: 'rv', instructions: 'Instruções' } })
    expect(parseAgentMarkdown('rv', '---\nname: a\n---\n')).toEqual({ skipped: 'vazio' })
  })

  it('lista só arquivos de texto de apoio, pequenos, dentro da pasta da skill', () => {
    const entry = (path: string, size: number) => ({ path, type: 'blob', size })
    const plan = planFromTree([
      entry('s/a/SKILL.md', 10), entry('s/a/references/guia.md', 500), entry('s/a/scripts/run.py', 300), entry('s/a/logo.png', 900),
      entry('s/a/grande.md', 70_000), entry('s/a/.oculto.md', 5), entry('s/a/vazio.md', 0), entry('s/b/SKILL.md', 10), entry('s/b/outro.md', 9),
    ], '', ['s/a'])
    expect(plan.skills[0].files.map(file => file.path)).toEqual(['s/a/references/guia.md', 's/a/scripts/run.py'])
    const many = planFromTree([entry('s/a/SKILL.md', 1), ...Array.from({ length: 30 }, (_, i) => entry(`s/a/r${String(i).padStart(2, '0')}.md`, 100))], '', ['s/a'])
    expect(many.skills[0].files).toHaveLength(12)
  })
})

describe('servidores MCP remotos', () => {
  it('aceita https com cabeçalhos e pede as variáveis ${VAR}', () => {
    const [server] = parseMcpServers({ mcpServers: { api: { type: 'http', url: 'https://mcp.exemplo.com/mcp', headers: { Authorization: 'Bearer ${TOKEN}', 'X-Fixo': 'a', Host: 'x', 'Content-Type': 'y' } } } })
    expect(server).toMatchObject({ url: 'https://mcp.exemplo.com/mcp', command: null, unsupported: '', envInputs: ['TOKEN'] })
    expect(server.headers).toEqual({ Authorization: 'Bearer ${TOKEN}', 'X-Fixo': 'a' })
    expect(fillHeaders(server.headers ?? {}, { TOKEN: 'abc' })).toEqual({ Authorization: 'Bearer abc', 'X-Fixo': 'a' })
  })
  it('recusa http fora do computador, SSE antigo e endereço com variável', () => {
    const servers = parseMcpServers({ mcpServers: {
      a: { url: 'http://exemplo.com/mcp' }, b: { type: 'sse', url: 'https://x.com/sse' }, c: { url: 'https://${HOST}/mcp' }, d: { url: 'http://localhost:3000/mcp' }, e: { url: 'https://u:p@x.com/' },
    } })
    expect(servers.map(server => server.unsupported !== '')).toEqual([true, true, true, false, true])
  })
  it('isRemoteUrl', () => {
    expect(isRemoteUrl('https://a.com/x')).toBe(true)
    expect(isRemoteUrl('http://127.0.0.1:1/x')).toBe(true)
    expect(isRemoteUrl('http://a.com')).toBe(false)
    expect(isRemoteUrl('https://a.com/a b')).toBe(false)
    expect(isRemoteUrl('')).toBe(false)
  })
})
