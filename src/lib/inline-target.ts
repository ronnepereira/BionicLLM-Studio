/** What a short piece of inline code in an answer points at: a web address to open or a path to reveal. */
export type InlineTarget = { kind: 'url'; url: string } | { kind: 'path'; path: string }

const WEB_URL = /^https?:\/\/[^\s<>"'`]+$/i
const LOCAL_URL = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})(?:[/?#][^\s<>"'`]*)?$/i
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/])[^\r\n<>"|?*]*$/

export function inlineTarget(text: string): InlineTarget | null {
  const value = text.trim()
  if (!value || value.length > 1000) return null
  if (WEB_URL.test(value)) return { kind: 'url', url: value }
  if (LOCAL_URL.test(value)) return { kind: 'url', url: `http://${value}` }
  if (WINDOWS_PATH.test(value)) return { kind: 'path', path: value.replace(/[\\/]+$/, (m) => (value.length > 3 ? '' : m)) }
  return null
}
