import { backendCall, isTauri } from './backend'
import { isMobile } from '../lib/device-kind'

/** Short lists the connector has always had (10 entries each). */
export type GitHubQuery = { action: 'repositories' }
  | { action: 'issues' | 'pull_requests'; repository: string }

/** Deeper reads: files, branches, commits, one PR or issue, checks, search. */
export type GitHubInspect =
  | { action: 'get_file'; repository: string; path: string; git_ref?: string }
  | { action: 'branches'; repository: string }
  | { action: 'commits'; repository: string; git_ref?: string }
  | { action: 'pull_request' | 'issue'; repository: string; number: number }
  | { action: 'checks'; repository: string; git_ref: string }
  | { action: 'search_code'; repository: string; query: string }
  | { action: 'workflow_runs'; repository: string; branch?: string }

/** `content` omitted deletes the file. */
export interface GitHubFileChange { path: string; content?: string }

/** The limits (no force push, no default-branch commits, no workflow files) live in Rust. */
export type GitHubWrite =
  | { action: 'create_branch'; repository: string; branch: string; from?: string }
  | { action: 'commit_files'; repository: string; branch: string; message: string; files: GitHubFileChange[] }
  | { action: 'open_pull_request'; repository: string; head: string; title: string; body?: string; base?: string }
  | { action: 'merge_pull_request'; repository: string; number: number; method?: 'squash' | 'merge' | 'rebase' }
  | { action: 'create_issue'; repository: string; title: string; body?: string }
  | { action: 'comment'; repository: string; number: number; body: string }
  | { action: 'set_issue_state'; repository: string; number: number; state: 'open' | 'closed' }
  | { action: 'dispatch_workflow'; repository: string; workflow: string; git_ref: string; inputs?: Record<string, string> }

export function githubAvailable() {
  return isTauri() && !isMobile() && typeof navigator !== 'undefined' && /Windows|Macintosh/i.test(navigator.userAgent)
}

export const githubStatus = () => backendCall<string | null>('studio_github_status')
export const connectGitHub = (token: string) => backendCall<string>('studio_github_connect', { token })
export const disconnectGitHub = () => backendCall<void>('studio_github_disconnect')

async function cancellable(command: string, input: unknown, signal: AbortSignal) {
  const requestId = crypto.randomUUID()
  const stop = () => { void backendCall('studio_github_cancel', { requestId }).catch(() => {}) }
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  try {
    const result = await backendCall(command, { input, requestId })
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

export const readGitHub = (input: GitHubQuery, signal: AbortSignal) => cancellable('studio_github_read', input, signal)
export const inspectGitHub = (input: GitHubInspect, signal: AbortSignal) => cancellable('studio_github_inspect', input, signal)
export const writeGitHub = (input: GitHubWrite, signal: AbortSignal) => cancellable('studio_github_write', input, signal)
