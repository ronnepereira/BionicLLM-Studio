import { useEffect, useState, type FormEvent } from 'react'
import { GitFork, Loader2 } from 'lucide-react'
import { connectGitHub, disconnectGitHub, githubAvailable, githubStatus } from '../../api/studio-github'
import { openExternal } from '../../api/backend'
import { useUiText } from '../../lib/ui-text'
import { ConnectorSection } from './ConnectorSection'

export function GitHubConnector() {
  const text = useUiText()
  const available = githubAvailable()
  const [login, setLogin] = useState<string | null>()
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!available) return
    let current = true
    void githubStatus().then(value => { if (current) setLogin(value) }).catch(() => {
      if (current) { setLogin(null); setError(text('Credential status unavailable')) }
    })
    return () => { current = false }
  }, [available, text])

  const update = async (disconnect = false) => {
    setBusy(true)
    setError('')
    const credential = token.trim()
    setToken('')
    try {
      if (disconnect) {
        await disconnectGitHub()
        setLogin(null)
      } else {
        setLogin(await connectGitHub(credential))
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (available && !busy && token.trim()) void update()
  }
  const status = !available ? text('GitHub requires Windows or macOS desktop')
    : login === undefined ? text('Checking credential…') : login ? `@${login}` : text('Not configured')
  const button = 'lu-control lu-control--outline inline-flex items-center gap-2 disabled:opacity-50'

  return <ConnectorSection testId="github-connector" title={<><GitFork size={17} className="text-lu-accent" />GitHub</>} status={status}>
    <p className="text-sm text-gray-500 dark:text-gray-400">{text('Let Chat in Agent mode and Code read and change repositories: files, commits, pull requests and issues. The token stays in the system vault.')}</p>
    <p className="text-xs text-gray-500">{text('Use a fine-grained token limited to the repositories you choose. Grant read and write access to Contents, Issues and Pull requests, and read access to Metadata. Add Actions only to let the model run workflows.')}</p>
    <p className="text-xs text-gray-500">{text('Changes go to a work branch and a pull request that the model merges itself once the checks pass. Force pushes, commits to the default branch and workflow files are never allowed.')}</p>
    <form onSubmit={submit} className="space-y-2">
      <label className="block text-sm" htmlFor="github-connector-token">{text('GitHub access token')}</label>
      <input id="github-connector-token" type="password" autoComplete="new-password" spellCheck={false} maxLength={300} value={token} onChange={event => setToken(event.target.value)} disabled={!available || busy || login === undefined} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-lu-panel disabled:opacity-50" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!available || busy || !token.trim()} className={button}>{busy && <Loader2 size={14} className="animate-spin" />}{text('Connect GitHub')}</button>
        <button type="button" disabled={busy || !login} className={button} onClick={() => void update(true)}>{text('Remove local credential')}</button>
        <button type="button" className={button} onClick={() => void openExternal('https://github.com/settings/personal-access-tokens/new').catch(() => setError(text('Could not open the project page.')))}>{text('Create GitHub token')}</button>
      </div>
    </form>
    {error && <p role="alert" className="break-words text-sm text-red-600 dark:text-red-400">{error}</p>}
  </ConnectorSection>
}
