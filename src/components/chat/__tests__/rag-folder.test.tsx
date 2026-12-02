/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RAGPanel } from '../RAGPanel'
import { useRAGStore } from '../../../stores/ragStore'

const mocks = vi.hoisted(() => ({
  ensureEmbeddingModel: vi.fn(async () => true),
  uploadDocument: vi.fn(),
}))

vi.mock('../../../hooks/useRAG', () => ({ useRAG: () => mocks }))
vi.mock('../../../hooks/useEmbedLane', () => ({ useEmbedLane: () => null }))

afterEach(() => { cleanup(); vi.clearAllMocks() })

it('keeps the supported documents in nested folders and continues after an unreadable file', async () => {
  const nested = new File(['notes'], 'notes.TXT')
  Object.defineProperty(nested, 'webkitRelativePath', { value: 'pesquisa/notas/notes.TXT' })
  const malformed = new File(['broken'], 'broken.pdf')
  const other = new File(['sheet'], 'table.xlsx')
  mocks.uploadDocument.mockRejectedValueOnce(new Error('Invalid PDF')).mockResolvedValueOnce(null)
  const { container } = render(<RAGPanel conversationId="folder-chat" />)
  const input = container.querySelector<HTMLInputElement>('input[webkitdirectory]')
  expect(input).toBeTruthy()
  fireEvent.change(input!, { target: { files: [malformed, other, nested] } })
  await screen.findByText(/Invalid PDF/)
  expect(mocks.uploadDocument.mock.calls).toEqual([[malformed], [nested]])
})

it('keeps each conversation’s queued file selection separate', () => {
  const store = useRAGStore.getState()
  const a = new File(['a'], 'a.pdf')
  const b = new File(['b'], 'b.txt')
  store.queueEmbeddingFile('folder-a', a)
  store.queueEmbeddingFile('folder-b', b)
  expect(store.takeEmbeddingQueue('folder-a')).toEqual([a])
  expect(store.takeEmbeddingQueue('folder-a')).toEqual([])
  expect(store.takeEmbeddingQueue('folder-b')).toEqual([b])
})
