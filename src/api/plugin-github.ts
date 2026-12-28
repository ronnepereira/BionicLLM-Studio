import { backendCall, isTauri } from './backend'
import { isRecord } from '../types/json-guards'
import type { TreeEntry } from '../lib/plugin-package'

export interface RepoRef { owner: string; repo: string; ref: string }

/** Um arquivo de texto de um repositório público do GitHub. */
export async function githubFile(src: RepoRef, path: string): Promise<string> {
  if (isTauri()) {
    const raw = await backendCall<string>('studio_plugin_github_file', { owner: src.owner, repo: src.repo, gitRef: src.ref, path })
    if (typeof raw !== 'string') throw new Error('Resposta inválida do GitHub.')
    return raw
  }
  const url = `https://raw.githubusercontent.com/${src.owner}/${src.repo}/${src.ref}/${path.split('/').map(encodeURIComponent).join('/')}`
  const response = await fetch(url, { signal: AbortSignal.timeout(25000), credentials: 'omit', redirect: 'error', cache: 'no-store' })
  if (!response.ok) throw new Error(`O GitHub respondeu ${response.status} ao buscar ${path}.`)
  return response.text()
}

/** Todos os arquivos do repositório (uma chamada à API de árvore do GitHub). */
export async function githubTree(src: RepoRef): Promise<TreeEntry[]> {
  let data: unknown
  if (isTauri()) {
    const raw = await backendCall<string>('studio_plugin_github_tree', { owner: src.owner, repo: src.repo, gitRef: src.ref })
    if (typeof raw !== 'string') throw new Error('Resposta inválida do GitHub.')
    data = JSON.parse(raw)
  } else {
    const response = await fetch(`https://api.github.com/repos/${src.owner}/${src.repo}/git/trees/${src.ref}?recursive=1`, { signal: AbortSignal.timeout(25000), credentials: 'omit', redirect: 'error', cache: 'no-store' })
    if (!response.ok) throw new Error(`O GitHub respondeu ${response.status} ao listar os arquivos.`)
    data = await response.json()
  }
  if (!isRecord(data) || !Array.isArray(data.tree)) throw new Error('Lista de arquivos inválida.')
  if (data.truncated === true) throw new Error('O repositório é grande demais para listar de uma vez.')
  return data.tree.flatMap(item => isRecord(item) && typeof item.path === 'string' && typeof item.type === 'string'
    ? [{ path: item.path, type: item.type, size: typeof item.size === 'number' ? item.size : undefined }] : [])
}

export async function githubJson(src: RepoRef, path: string): Promise<unknown> {
  return JSON.parse(await githubFile(src, path))
}
