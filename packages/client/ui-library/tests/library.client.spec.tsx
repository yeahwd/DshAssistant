// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { LibraryHit, LibrarySourceId } from '@deepseek-ai/dsh-library/types'
import { Library } from '../src/client/Library.tsx'
import type { LibraryOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const hit: LibraryHit = { source: { id: 'source' as LibrarySourceId, workspaceId: 'a' as WorkspaceId, path: 'report.md', category: '' }, citation: { sourceId: 'source' as LibrarySourceId, version: 'a'.repeat(64), startLine: 2, endLine: 2 }, text: 'Current source line' }
function fixture() {
  const operations: LibraryOperations = {
    collaborationAddress: vi.fn(async () => ({ ok: true as const, value: 'https://team.example/library' })),
    list: vi.fn<LibraryOperations['list']>(async () => ({ ok: true, value: [{ ...hit.source, state: 'indexed', version: hit.citation.version }] })),
    importFile: vi.fn<LibraryOperations['importFile']>(async () => ({ ok: false })), remove: vi.fn<LibraryOperations['remove']>(async () => ({ ok: true, value: undefined })),
    search: vi.fn<LibraryOperations['search']>(async () => ({ ok: true, value: { hits: [hit], incomplete: [], truncated: false } })),
    sessions: vi.fn<LibraryOperations['sessions']>(async () => ({ ok: true, value: { items: [], hasMore: false } })),
  }
  const workspaces: WorkspaceSnapshot = { items: [{ workspaceId: 'a' as WorkspaceId, title: 'Project A', path: '/a', sessionIds: [], createdAt: '', updatedAt: '' }], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  const props = { operations, back: vi.fn(), openSession: vi.fn(), t: (key: keyof typeof en) => en[key],
    useWorkspaces: <T,>(select: (state: WorkspaceSnapshot) => T) => select(workspaces),
    useResource: () => ({ status: 'failed', value: { ...hit, text: 'Stale retained resource' }, failure: undefined }),
  } as Parameters<typeof Library>[0]
  return { operations, props }
}
async function select() {
  fireEvent.change(screen.getByLabelText(en.workspace), { target: { value: 'a' } })
  await screen.findByRole('heading', { name: 'report.md' })
}
it('keeps failed import input and confirms removal before writing', async () => {
  const { props, operations } = fixture()
  render(<Library {...props} />); await select()
  fireEvent.change(screen.getByLabelText(en.path), { target: { value: '../private.txt' } })
  fireEvent.click(screen.getByRole('button', { name: en.import }))
  await screen.findByRole('alert')
  expect(screen.getByLabelText<HTMLInputElement>(en.path).value).toBe('../private.txt')
  fireEvent.click(screen.getByRole('button', { name: en.remove }))
  expect(operations.remove).not.toHaveBeenCalled()
  expect(screen.getByText(en.confirm)).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: en.remove }).at(-1)!)
  await waitFor(() =>{  expect(operations.remove).toHaveBeenCalledWith('a', 'source') })
})
it('separates library and conversation sources and hides unverified resource content', async () => {
  const { props } = fixture()
  render(<Library {...props} />); await select()
  fireEvent.change(screen.getByLabelText(en.query), { target: { value: 'source' } })
  fireEvent.click(screen.getByRole('button', { name: en.search }))
  await screen.findByText(hit.text)
  expect(screen.getByRole('heading', { name: en.library })).toBeTruthy()
  expect(screen.getByRole('heading', { name: en.sessions })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.open }))
  expect(screen.getByText(en.citationFailed)).toBeTruthy()
  expect(screen.queryByText('Stale retained resource')).toBeNull()
})
it('marks incomplete sources and truncated results separately from a no-hit answer', async () => {
  const { props, operations } = fixture()
  vi.mocked(operations.search).mockResolvedValue({ ok: true, value: { hits: [], incomplete: [{ ...hit.source, state: 'incomplete', issue: 'unsupported' }], truncated: true } })
  render(<Library {...props} />); await select()
  fireEvent.change(screen.getByLabelText(en.query), { target: { value: 'source' } })
  fireEvent.click(screen.getByRole('button', { name: en.search }))
  await screen.findByText(en.noHits)
  expect(screen.getByText(en.incomplete)).toBeTruthy()
  expect(screen.getByText(en.truncated)).toBeTruthy()
})

it('opens the configured team library without sending the local account', async () => {
  const { props } = fixture()
  const { findByRole } = render(<Library {...props} />)
  expect((await findByRole('link', { name: en.collaboration })).getAttribute('href')).toBe('https://team.example/library')
})
