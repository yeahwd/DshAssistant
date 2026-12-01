// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemoryCollection, MemoryId } from '@deepseek-ai/dsh-personal-memory/types'
import { Memory } from '../src/client/Memory.tsx'
import type { MemoryOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const collection: MemoryCollection = { revision: 1, enabled: true, entries: [{ id: 'one' as MemoryId, revision: 1, topic: 'format', text: 'Use lists.', enabled: true }] }
function fixture() {
  const operations: MemoryOperations = {
    read: vi.fn<MemoryOperations['read']>(async () => ({ ok: true, value: collection })),
    save: vi.fn<MemoryOperations['save']>(async () => ({ ok: false, error: 'conflict' })),
    remove: vi.fn<MemoryOperations['remove']>(async () => ({ ok: true, value: { ...collection, revision: 2, entries: [] } })),
    setExtraction: vi.fn<MemoryOperations['setExtraction']>(async () => ({ ok: true, value: { ...collection, extractionEnabled: true } })),
    setEnabled: vi.fn<MemoryOperations['setEnabled']>(async () => ({ ok: true, value: { ...collection, revision: 2, enabled: false } })),
  }
  const workspaces: WorkspaceSnapshot = {
    items: [{ workspaceId: 'a' as WorkspaceId, title: 'Project A', path: '/a', sessionIds: [], createdAt: '', updatedAt: '' }],
    archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }
  const props = {
    operations, back: vi.fn(), t: (key: keyof typeof en) => en[key],
    useWorkspaces: <T,>(select: (state: WorkspaceSnapshot) => T) => select(workspaces),
  } as Parameters<typeof Memory>[0]
  return { operations, props }
}

it('retains a conflicting draft and prevents a blind retry or scope switch', async () => {
  const { props, operations } = fixture()
  render(<Memory {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: en.edit }))
  fireEvent.change(screen.getByLabelText(en.text), { target: { value: 'Prefer paragraphs.' } })
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  expect((await screen.findByRole('alert')).textContent).toBe(en['error.conflict'])
  expect(screen.getByLabelText<HTMLTextAreaElement>(en.text).value).toBe('Prefer paragraphs.')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(true)
  expect(screen.getByLabelText<HTMLSelectElement>(en.scope).disabled).toBe(true)
  expect(operations.save).toHaveBeenCalledWith({ kind: 'personal' }, 1, expect.objectContaining({ text: 'Prefer paragraphs.' }), 'one')
})

it('explains retained history and requires confirmation before deleting', async () => {
  const { props, operations } = fixture()
  render(<Memory {...props} />)
  expect(screen.getByText(en.historyHelp)).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: en.remove }))
  expect(operations.remove).not.toHaveBeenCalled()
  expect(screen.getByText(en.confirmDelete)).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: en.remove }).at(-1)!)
  await screen.findByText(en.empty)
  expect(operations.remove).toHaveBeenCalledWith({ kind: 'personal' }, 1, 'one')
})

it('disables recall without deleting facts', async () => {
  const { props } = fixture()
  render(<Memory {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: en.disableScope }))
  await screen.findByText(en.scopeOff)
  expect(screen.getByText('Use lists.')).toBeTruthy()
})

it('never renders an old scope while the newly selected scope is loading', async () => {
  const { props, operations } = fixture()
  const pending = Promise.withResolvers<Awaited<ReturnType<MemoryOperations['read']>>>()
  vi.mocked(operations.read).mockImplementation(scope => scope.kind === 'personal' ? Promise.resolve({ ok: true, value: collection }) : pending.promise)
  render(<Memory {...props} />)
  await screen.findByText('Use lists.')
  fireEvent.change(screen.getByLabelText(en.scope), { target: { value: 'a' } })
  expect(screen.queryByText('Use lists.')).toBeNull()
  pending.resolve({ ok: true, value: { revision: 0, enabled: true, entries: [] } })
  await waitFor(() => { expect(screen.getByText(en.empty)).toBeTruthy() })
})

it('keeps extraction off by default and requires owner confirmation of a pending candidate', async () => {
  const { props, operations } = fixture()
  vi.mocked(operations.read).mockResolvedValue({ ok: true, value: {
    ...collection, entries: [{ ...collection.entries[0]!, enabled: false, pending: true }],
  } })
  render(<Memory {...props} />)
  expect((await screen.findByLabelText<HTMLInputElement>(en.extraction)).checked).toBe(false)
  expect(screen.getByText(en.pending)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  await waitFor(() => {
    expect(operations.save).toHaveBeenCalledWith({ kind: 'personal' }, 1, expect.objectContaining({ enabled: true }), 'one')
  })
})
