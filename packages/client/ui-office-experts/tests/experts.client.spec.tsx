// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ExpertSummary } from '@deepseek-ai/dsh-office-experts/types'
import { Experts } from '../src/client/Experts.tsx'
import type { ExpertOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const expert: ExpertSummary = {
  id: 'alpha' as ExpertSummary['id'], revision: 1, enabled: true,
  current: { name: 'Alpha', instructions: 'Saved instructions', version: 1, files: true, shell: false, skills: ['missing-skill'], connectors: [] },
}
function fixture() {
  const operations: ExpertOperations = {
    list: vi.fn<ExpertOperations['list']>(async () => ({ ok: true, value: [expert] })),
    catalog: async () => ({ ok: true, value: { skills: ['installed-skill'], connectors: [], complete: true } }),
    save: vi.fn<ExpertOperations['save']>(async () => ({ ok: false, error: { kind: 'conflict', missing: [] } })),
    toggle: vi.fn<ExpertOperations['toggle']>(async () => ({ ok: true, value: { ...expert, enabled: false } })),
    remove: vi.fn<ExpertOperations['remove']>(async () => ({ ok: true, value: undefined })),
    start: vi.fn<ExpertOperations['start']>(async () => ({ ok: false, error: { kind: 'dependencies', missing: [{ kind: 'skill', name: 'missing-skill' }] } })),
  }
  const workspaces: WorkspaceSnapshot = { items: [{ workspaceId: 'workspace' as WorkspaceId, title: 'Workspace', path: '/workspace', sessionIds: [], createdAt: '', updatedAt: '' }], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  const props = { operations, open: vi.fn(), back: vi.fn(), t: (key: keyof typeof en) => en[key],
    useWorkspaces: <T,>(select: (state: WorkspaceSnapshot) => T) => select(workspaces),
  } as Parameters<typeof Experts>[0]
  return { operations, props }
}

it('retains edited instructions and missing skill choices on a conflicting save', async () => {
  const { operations, props } = fixture()
  render(<Experts {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: en.edit }))
  const instructions = screen.getByLabelText(en.instructions)
  fireEvent.change(instructions, { target: { value: 'Unsaved instructions' } })
  expect((screen.getByLabelText<HTMLInputElement>('missing-skill')).checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  expect((await screen.findByRole('alert')).textContent).toContain(en['error.conflict'])
  expect((instructions as HTMLTextAreaElement).value).toBe('Unsaved instructions')
  expect(operations.save).toHaveBeenCalledWith(expect.objectContaining({ instructions: 'Unsaved instructions', skills: ['missing-skill'] }), expert)
})

it('copies a saved definition into a new editable draft without modifying its source', async () => {
  const { operations, props } = fixture()
  render(<Experts {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: en.copy }))
  expect((screen.getByLabelText<HTMLInputElement>(en.name)).value).toBe('Alpha')
  fireEvent.change(screen.getByLabelText(en.name), { target: { value: 'Beta' } })
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  await waitFor(() =>{  expect(operations.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Beta' }), undefined) })
  expect(expert.current.name).toBe('Alpha')
})

it('reports missing dependencies without navigating and confirms deletion before sending it', async () => {
  const { operations, props } = fixture()
  render(<Experts {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: en.start }))
  expect((await screen.findByRole('alert')).textContent).toContain('missing-skill')
  expect(props.open).not.toHaveBeenCalled()
  expect(operations.start).toHaveBeenCalledWith(expert, 'workspace')
  fireEvent.click(screen.getByRole('button', { name: en.remove }))
  expect(screen.getByText(en.confirmDelete)).toBeTruthy()
  expect(operations.remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByRole('button', { name: en.remove })[1]!)
  await waitFor(() =>{  expect(operations.remove).toHaveBeenCalledWith(expert) })
})
