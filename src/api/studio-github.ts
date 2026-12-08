import { backendCall, isTauri } from './backend'
import { isMobile } from '../lib/device-kind'

export type GitHubQuery = { action: 'repositories' }
  | { action: 'issues' | 'pull_requests'; repository: string }

export function githubAvailable() {
  return isTauri() && !isMobile() && typeof navigator !== 'undefined' && /Windows|Macintosh/i.test(navigator.userAgent)
}

export const githubStatus = () => backendCall<string | null>('studio_github_status')
export const connectGitHub = (token: string) => backendCall<string>('studio_github_connect', { token })
export const disconnectGitHub = () => backendCall<void>('studio_github_disconnect')

export async function readGitHub(input: GitHubQuery, signal: AbortSignal) {
  const requestId = crypto.randomUUID()
  const stop = () => { void backendCall('studio_github_cancel', { requestId }).catch(() => {}) }
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  try {
    const result = await backendCall('studio_github_read', { input, requestId })
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
