import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  githubAvailable: vi.fn(() => true),
  readGitHub: vi.fn(async () => ({ items: [] })),
  inspectGitHub: vi.fn(async () => ({ branches: [] })),
  writeGitHub: vi.fn(async () => ({ commit: 'abc1234' })),
}))
vi.mock('../../studio-github', () => api)

import { registerGitHubTool } from '../github-tools'
import { resolveApprovalLevel, SELF_GATED_TOOLS } from '../../../lib/agent-approval-policy'
import { allowedInReadOnlyTurn } from '../../../lib/mutating-tools'

type Handler = (args: Record<string, unknown>) => Promise<string>
const handlers = new Map<string, Handler>()
const withdrawn: string[] = []
const registry = {
  registerBuiltin: (definition: { name: string }, handler: Handler) => { handlers.set(definition.name, handler) },
  withdrawBuiltin: (name: string) => { withdrawn.push(name) },
}
const call = (tool: string, args: Record<string, unknown>) => handlers.get(tool)!(args)

beforeEach(() => {
  handlers.clear(); withdrawn.length = 0
  Object.values(api).forEach(fn => fn.mockClear())
  api.githubAvailable.mockReturnValue(true)
  registerGitHubTool(registry as never)
})

describe('github_write', () => {
  it('commits several files in one call and returns the result as untrusted data', async () => {
    const out = await call('github_write', { action: 'commit_files', repository: 'o/r', branch: 'fix', message: 'm', files: [{ path: 'a.ts', content: 'x' }, { path: 'old.ts' }] })
    expect(api.writeGitHub).toHaveBeenCalledWith({ action: 'commit_files', repository: 'o/r', branch: 'fix', message: 'm', files: [{ path: 'a.ts', content: 'x' }, { path: 'old.ts' }] }, expect.any(AbortSignal))
    expect(JSON.parse(out)).toMatchObject({ content_is_untrusted_data: true, result: { commit: 'abc1234' } })
  })

  it('opens a PR from branch and merges with the default method', async () => {
    await call('github_write', { action: 'open_pull_request', repository: 'o/r', branch: 'fix', title: 'T' })
    expect(api.writeGitHub).toHaveBeenLastCalledWith({ action: 'open_pull_request', repository: 'o/r', head: 'fix', title: 'T' }, expect.any(AbortSignal))
    await call('github_write', { action: 'merge_pull_request', repository: 'o/r', number: 3 })
    expect(api.writeGitHub).toHaveBeenLastCalledWith({ action: 'merge_pull_request', repository: 'o/r', number: 3 }, expect.any(AbortSignal))
  })

  it.each([
    [{ action: 'delete_repo', repository: 'o/r' }],
    [{ action: 'commit_files', repository: 'o/r', branch: 'b', message: 'm', files: [] }],
    [{ action: 'commit_files', repository: 'o/r', branch: 'b', message: 'm', files: [{ path: 1 }] }],
    [{ action: 'merge_pull_request', repository: 'o/r' }],
    [{ action: 'set_issue_state', repository: 'o/r', number: 1, state: 'deleted' }],
    [{ action: 'create_branch', branch: 'x' }],
  ])('rejects bad input without calling the backend: %j', async args => {
    expect(await call('github_write', args)).toMatch(/^Error:/)
    expect(api.writeGitHub).not.toHaveBeenCalled()
  })

  it('returns backend refusals as text the model can read', async () => {
    api.writeGitHub.mockRejectedValueOnce(new Error('Commit direto na branch padrão é bloqueado.'))
    expect(await call('github_write', { action: 'create_branch', repository: 'o/r', branch: 'main' })).toBe('Error: Commit direto na branch padrão é bloqueado.')
  })
})

describe('github_read', () => {
  it('keeps the old lists and routes the new reads to inspect', async () => {
    await call('github_read', { action: 'issues', repository: 'o/r' })
    expect(api.readGitHub).toHaveBeenCalledWith({ action: 'issues', repository: 'o/r' }, expect.any(AbortSignal))
    await call('github_read', { action: 'get_file', repository: 'o/r', path: 'src/a.ts', ref: 'fix' })
    expect(api.inspectGitHub).toHaveBeenCalledWith({ action: 'get_file', repository: 'o/r', path: 'src/a.ts', git_ref: 'fix' }, expect.any(AbortSignal))
    await call('github_read', { action: 'checks', repository: 'o/r', ref: 'fix' })
    expect(api.inspectGitHub).toHaveBeenLastCalledWith({ action: 'checks', repository: 'o/r', git_ref: 'fix' }, expect.any(AbortSignal))
  })

  it('needs a number for one pull request and a repository for everything but the list', async () => {
    expect(await call('github_read', { action: 'pull_request', repository: 'o/r' })).toMatch(/^Error:/)
    expect(await call('github_read', { action: 'branches' })).toMatch(/^Error:/)
    expect(api.inspectGitHub).not.toHaveBeenCalled()
  })
})

it('is not offered where the connector is unavailable', () => {
  handlers.clear(); api.githubAvailable.mockReturnValue(false)
  registerGitHubTool(registry as never)
  expect(withdrawn).toEqual(['github_read', 'github_write'])
})

describe('approval', () => {
  const front = { categoryLevel: 'confirm' as const, codexMode: null, readOnlyRun: false }
  it('does not ask per call, but blocked and read-only runs still refuse', () => {
    expect(SELF_GATED_TOOLS.has('github_write')).toBe(true)
    expect(resolveApprovalLevel('github_write', front)).toBe('auto')
    expect(resolveApprovalLevel('github_write', { ...front, categoryLevel: 'blocked' })).toBe('blocked')
    expect(resolveApprovalLevel('github_write', { ...front, readOnlyRun: true })).toBe('blocked')
    expect(allowedInReadOnlyTurn('github_write')).toBe(false)
    expect(allowedInReadOnlyTurn('github_read')).toBe(true)
  })
})
