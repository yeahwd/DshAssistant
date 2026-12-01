/** Selected edits preserve original file bytes outside the addressed UTF-16 span. */
import { expect, it } from 'vitest'
import { applyChange, manualChange, markdown } from '../src/markdown.ts'
import { historySchema, replay, type EditRecord } from '../src/history.ts'
import type { ProposalId } from '../src/types.ts'

it('edits only the second occurrence after astral text, preserving BOM and mixed newlines', () => {
  const raw = '\uFEFF## 😀\r\nsame\nsame\r\n尾\r'
  const start = markdown.display(raw).lastIndexOf('same')
  const change = markdown.replace(raw, start, start + 4, 'next\nline')
  expect(applyChange(raw, change)).toBe('\uFEFF## 😀\r\nsame\nnext\r\nline\r\n尾\r')
})
it('maps a manual change without splitting a surrogate pair', () => {
  const raw = '\uFEFFa😀\r\nlast\n'
  const draft = 'a😁\nlast\n'
  expect(applyChange(raw, manualChange(markdown, raw, draft))).toBe('\uFEFFa😁\r\nlast\n')
})
it.each([[-1, 0], [1, 2], [0, 3], [2, 1], [0.5, 1]])('rejects invalid UTF-16 range %i…%i', (start, end) => {
  expect(() => markdown.replace('😀', start, end, 'x')).toThrow()
})
it('rejects malformed replacement and changed splice contents', () => {
  expect(() => markdown.replace('x', 0, 1, '\uD800')).toThrow()
  expect(() => applyChange('different', { before: 'x', after: 'y', offset: 0 })).toThrow()
})
it('recovers a pending review and reversible change from a checkpoint and log suffix', () => {
  const path = '/work/sample.md', id = 'proposal' as ProposalId
  const proposal = { start: 0, end: 1, before: 'x', after: 'y', id, version: 'v1' }
  const change = { offset: 0, before: 'x', after: 'y' }
  const entries: EditRecord[] = [
    { kind: 'propose', path, proposal }, { kind: 'reject', path, id }, { kind: 'propose', path, proposal },
    { kind: 'intent', action: 'accept', base: 'v1', change, path, proposalId: id },
    { kind: 'written', action: 'accept', base: 'v1', version: 'v2', change, path, proposalId: id },
    { kind: 'written', action: 'undo', base: 'v2', version: 'v3', change: { offset: 0, before: 'y', after: 'x' }, path, proposalId: null },
  ]
  const checkpoint = historySchema.parse(JSON.parse(JSON.stringify(entries.slice(0, 4).reduce(replay, {}))))
  expect(checkpoint[path]?.proposal).toEqual(proposal)
  expect(checkpoint[path]?.change).toBeNull()
  expect(entries.slice(4).reduce(replay, checkpoint)).toEqual(entries.reduce(replay, {}))
  expect(entries.reduce(replay, {})[path]).toEqual({ change, version: 'v3', undone: true, proposal: null })
})

it('recovers outstanding Word proposals without publishing files or consuming a newer review', async () => {
  const { replayWord, wordReviewsSchema } = await import('../src/word-history.ts')
  const data = { path: '/report.docx', version: 'v1', key: 'copy' as import('../src/types.ts').WordCopyId,
    bookmark: 'mark' as import('../src/types.ts').WordBookmarkId }
  const proposed = replayWord({}, { ...data, kind: 'proposed', before: 'old', after: 'new' })
  const checkpoint = wordReviewsSchema.parse(proposed)
  expect(replayWord(checkpoint, { ...data, kind: 'export-intent', destination: '/copy.docx', sha256: 'abc' })).toEqual(proposed)
  expect(replayWord(checkpoint, { ...data, kind: 'decision', bookmark: 'different' as typeof data.bookmark, accept: true })).toEqual(proposed)
  expect(replayWord(checkpoint, { ...data, kind: 'decision', accept: false })).toEqual({})
})
