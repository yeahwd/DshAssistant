// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { OfficeSkillId, OfficeSkillRow } from '@deepseek-ai/dsh-office-skills/types'
import { Skills } from '../src/client/Skills.tsx'
import type { SkillOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const row: OfficeSkillRow = { id: 'skill-id' as OfficeSkillId, revision: 2, version: 2, name: 'review-report', description: 'Review reports', provider: 'office-library', enabled: true, available: false, problems: [{ kind: 'command', name: 'report-runtime' }] }
function fixture() {
  const operations: SkillOperations = {
    inspect: async () => ({ ok: true, value: { name: row.name, description: row.description,
      requirements: { commands: [], bundles: [] }, problems: [], findings: [] } }),
    history: async () => ({ ok: true, value: [{ version: 1, content: 'Original instructions', requirements: { commands: [], bundles: [] } }] }),
    list: async () => ({ ok: true, value: { rows: [row], complete: true } }),
    detail: async () => ({ ok: true, value: 'Review source material' }),
    import: vi.fn<SkillOperations['import']>(async () => ({ ok: false, error: 'invalid' })),
    update: vi.fn<SkillOperations['update']>(async () => ({ ok: false, error: 'conflict' })),
    toggle: vi.fn<SkillOperations['toggle']>(async () => ({ ok: true, value: undefined })),
    remove: vi.fn<SkillOperations['remove']>(async () => ({ ok: true, value: undefined })),
  }
  const state: WorkspaceSnapshot = { items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  const props = { operations, back: vi.fn(), experts: vi.fn(), plugins: vi.fn(), t: (key: keyof typeof en) => en[key],
    useWorkspaces: <T,>(select: (snapshot: WorkspaceSnapshot) => T) => select(state) } as Parameters<typeof Skills>[0]
  return { operations, props }
}
it('keeps the replacement path and installed version after a rejected update', async () => {
  const { props, operations } = fixture(); render(<Skills {...props} />)
  await screen.findByText('Missing program: report-runtime')
  fireEvent.change(screen.getByLabelText(en.path), { target: { value: '/local/replacement' } })
  fireEvent.click(screen.getByRole('button', { name: en.update }))
  expect((await screen.findByRole('alert')).textContent).toBe(en['error.conflict'])
  expect(screen.getByLabelText<HTMLInputElement>(en.path).value).toBe('/local/replacement')
  expect(screen.getByText('Installed version 2 · Unavailable')).toBeTruthy()
  expect(operations.update).toHaveBeenCalledWith(row.id, 2, '/local/replacement')
})
it('searches descriptions, exposes instructions and confirms removal before sending it', async () => {
  const { props, operations } = fixture(); render(<Skills {...props} />)
  await screen.findByText(row.name)
  fireEvent.change(screen.getByLabelText(en.search), { target: { value: 'absent' } })
  expect(screen.queryByText(row.name)).toBeNull()
  fireEvent.change(screen.getByLabelText(en.search), { target: { value: 'reports' } })
  fireEvent.click(screen.getByRole('button', { name: en.details }))
  await screen.findByText('Review source material')
  fireEvent.click(screen.getByRole('button', { name: en.remove }))
  expect(operations.remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(screen.queryByRole('button', { name: en.confirmRemove })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.remove }))
  fireEvent.click(screen.getByRole('button', { name: en.confirmRemove }))
  await waitFor(() => { expect(operations.remove).toHaveBeenCalledWith(row.id, 2) })
})

it('disables repeated imports while pending and retains the path after rejection', async () => {
  const { props, operations } = fixture()
  const pending = Promise.withResolvers<Awaited<ReturnType<SkillOperations['import']>>>()
  operations.import = vi.fn(() => pending.promise)
  render(<Skills {...props} />)
  await screen.findByText(row.name)
  fireEvent.change(screen.getByLabelText(en.path), { target: { value: '/reviewed/skill' } })
  const button = screen.getByRole('button', { name: en.import })
  fireEvent.click(button); fireEvent.click(button)
  expect(operations.import).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText<HTMLInputElement>(en.path).disabled).toBe(true)
  pending.resolve({ ok: false, error: 'invalid' })
  expect((await screen.findByRole('alert')).textContent).toBe(en['error.invalid'])
  expect(screen.getByLabelText<HTMLInputElement>(en.path).value).toBe('/reviewed/skill')
  expect(screen.getByLabelText<HTMLInputElement>(en.path).disabled).toBe(false)
})
