/**
 * Run: npx vitest run src/lib/__tests__/mcp-catalog.test.ts
 */
import { describe, expect, it } from 'vitest'
import { buildServerConfig, commandLine, CURATED_MCP, parseRegistryPage, planInstall } from '../mcp-catalog'

const registryReply = {
  servers: [
    { server: { name: 'io.github.acme/sql', description: 'SQL tools', version: '1.2.0', repository: { url: 'https://github.com/acme/sql' },
      packages: [{ registryType: 'npm', identifier: '@acme/sql-mcp', version: '1.2.0', transport: { type: 'stdio' },
        environmentVariables: [{ name: 'DB_URL', description: 'conn', isRequired: true, isSecret: true }],
        packageArguments: [{ type: 'positional', valueHint: 'folder', isRequired: true }] }] } },
    { server: { name: 'io.github.acme/remote', version: '1', remotes: [{ type: 'streamable-http', url: 'https://x.test/mcp' }] } },
    { server: { name: 'io.github.acme/docker', version: '1', packages: [{ registryType: 'oci', identifier: 'ghcr.io/acme/x', transport: { type: 'stdio' } }] } },
    { server: { name: 'bad name with spaces' } },
    'lixo',
    { server: { name: 'io.github.acme/sql' } },
  ],
  metadata: { nextCursor: 'abc123', count: 3 },
}

describe('leitura do registry', () => {
  const page = parseRegistryPage(registryReply)
  it('mantém só servidores válidos, sem repetir, e guarda o cursor', () => {
    expect(page.entries.map((e) => e.name)).toEqual(['io.github.acme/sql', 'io.github.acme/remote', 'io.github.acme/docker'])
    expect(page.nextCursor).toBe('abc123')
  })
  it('resposta estranha vira lista vazia, não erro', () => {
    expect(parseRegistryPage(null).entries).toEqual([])
    expect(parseRegistryPage({ servers: 'x' }).entries).toEqual([])
    expect(parseRegistryPage({ servers: [], metadata: { nextCursor: 'a b;rm' } }).nextCursor).toBeNull()
  })
  it('só aceita repositório https', () => {
    expect(parseRegistryPage({ servers: [{ server: { name: 'a/b', repository: { url: 'javascript:alert(1)' } } }] }).entries[0].repository).toBe('')
  })
})

describe('plano de instalação', () => {
  const [sql, remote, docker] = parseRegistryPage(registryReply).entries
  it('npm vira npx -y com a versão fixada', () => {
    const plan = planInstall(sql)
    expect(plan).toMatchObject({ ok: true, command: 'npx', prerequisite: 'Node.js', baseArgs: ['-y', '@acme/sql-mcp@1.2.0'] })
  })
  it('servidor remoto e Docker são recusados com motivo', () => {
    expect(planInstall(remote)).toMatchObject({ ok: false })
    expect(planInstall(docker)).toMatchObject({ ok: false })
  })
  it('identificador com cara de opção ou de comando é recusado', () => {
    const evil = parseRegistryPage({ servers: [{ server: { name: 'a/b', packages: [{ registryType: 'npm', identifier: '--yes; rm -rf', transport: { type: 'stdio' } }] } }] }).entries[0]
    expect(planInstall(evil)).toMatchObject({ ok: false })
  })
  it('pacote com transporte http não é rodado como stdio', () => {
    const http = parseRegistryPage({ servers: [{ server: { name: 'a/b', packages: [{ registryType: 'npm', identifier: 'x', transport: { type: 'streamable-http' } }] } }] }).entries[0]
    expect(planInstall(http)).toMatchObject({ ok: false })
  })
})

describe('montagem do servidor', () => {
  const sql = parseRegistryPage(registryReply).entries[0]
  const plan = planInstall(sql)
  if (!plan.ok) throw new Error('plano esperado')
  it('exige o que o servidor exige', () => {
    expect(buildServerConfig(sql, plan, { env: {}, positional: ['C:\\dados'] })).toMatchObject({ ok: false })
    expect(buildServerConfig(sql, plan, { env: { DB_URL: 'x' }, positional: [] })).toMatchObject({ ok: false })
  })
  it('monta comando, argumentos e variáveis', () => {
    const built = buildServerConfig(sql, plan, { env: { DB_URL: 'postgres://x' }, positional: ['C:\\dados'] })
    expect(built).toMatchObject({ ok: true, command: 'npx', args: ['-y', '@acme/sql-mcp@1.2.0', 'C:\\dados'], env: { DB_URL: 'postgres://x' } })
    if (built.ok) expect(built.id).toBe('catalog-io-github-acme-sql')
  })
  it('um valor digitado nunca vira opção do pacote', () => {
    expect(buildServerConfig(sql, plan, { env: { DB_URL: 'x' }, positional: ['--eval=1'] })).toMatchObject({ ok: false })
  })
  it('mostra o comando como será executado, com aspas quando precisa', () => {
    expect(commandLine('npx', ['-y', 'pkg@1', 'C:\\minha pasta'])).toBe('npx -y pkg@1 "C:\\minha pasta"')
  })
})

describe('lista curada', () => {
  it('todas as entradas são instaláveis e o Blender avisa do addon', () => {
    for (const entry of CURATED_MCP) expect(planInstall(entry).ok, entry.name).toBe(true)
    const blender = CURATED_MCP.find((e) => e.name === 'curated/blender')
    expect(planInstall(blender!)).toMatchObject({ command: 'uvx', baseArgs: ['mcp-for-blender'] })
    expect(blender?.afterInstall).toContain('install-addon')
  })
})
