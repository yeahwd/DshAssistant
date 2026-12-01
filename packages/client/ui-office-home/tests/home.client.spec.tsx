// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import { OfficeBrand, OfficeHeading, OfficeHome, OfficeIcon, OfficePage, type OfficeHomeProps } from '../src/client/OfficeHome.tsx'
import type { OfficeMember, OfficeMemberBridge } from '../src/index.ts'
import { OfficeMemberFooter } from '../src/client/OfficeMemberFooter.tsx'
import { en, zh } from '../src/client/locales.ts'
import { apply as hostApply } from '../src/index.ts'

afterEach(cleanup)

function row(id: string, value: Partial<SessionSummary> = {}): SessionSummary {
  return { id: id as SessionSummary['id'], displayTitle: id, blank: false, running: false, retainedBy: {}, updatedAt: 1, ...value }
}

function fixture() {
  const blank = row('draft', { blank: true, retainedBy: { mainView: 1 } })
  const sessions: SessionListState = { ids: [blank.id], byId: { [blank.id]: blank }, phase: 'ready', projectionsBySession: {} }
  const workspaces: WorkspaceSnapshot = {
    items: [{ workspaceId: 'workspace' as WorkspaceId, title: 'Workspace', path: '/workspace', sessionIds: [blank.id], createdAt: '', updatedAt: '' }],
    archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }
  const state: { connection: ConnectionState | undefined; canCreate: boolean } = { connection: 'connected', canCreate: true }
  const props = {
    t: (key: keyof typeof en) => en[key],
    useSessions: <T,>(select: (value: SessionListState) => T) => select(sessions),
    useWorkspaces: <T,>(select: (value: WorkspaceSnapshot) => T) => select(workspaces),
    useConnection: <T,>(select: (value: ConnectionState | undefined) => T) => select(state.connection),
    useRemoteAccess: () => state.canCreate,
    draft: vi.fn(), open: vi.fn(), retry: vi.fn(), back: vi.fn(),
  } as OfficeHomeProps
  return { props, sessions, workspaces, state }
}

describe('office home', () => {
  it('stages all three editable prompts in the selected workspace without submitting', () => {
    const { props } = fixture()
    render(<OfficeHome {...props} />)
    for (const template of ['document', 'research', 'automation'] as const) {
      fireEvent.click(screen.getByRole('button', { name: en[template] }))
      expect(props.draft).toHaveBeenLastCalledWith('workspace', en[`${template}Prompt`])
    }
    expect(props.open).not.toHaveBeenCalled()
    expect(screen.getByText(en.templateHint)).toBeTruthy()
    expect(screen.getByText(en.empty)).toBeTruthy()
  })

  it('distinguishes initial loading, empty, disconnected, retrying and recovered states', () => {
    const { props, sessions, state } = fixture()
    sessions.phase = 'pending'
    const view = render(<OfficeHome {...props} />)
    expect(screen.getByRole('status').textContent).toBe(en.loading)
    expect(screen.queryByText(en.empty)).toBeNull()
    state.connection = 'disconnected'
    view.rerender(<OfficeHome {...props} />)
    expect(screen.getByRole('alert').textContent).toContain(en.unavailable)
    fireEvent.click(screen.getByRole('button', { name: en.retry }))
    expect(props.retry).toHaveBeenCalledOnce()
    state.connection = 'connecting'
    view.rerender(<OfficeHome {...props} />)
    expect(screen.getByRole('status').textContent).toBe(en.loading)
    state.connection = 'connected'; sessions.phase = 'ready'
    view.rerender(<OfficeHome {...props} />)
    expect(screen.getByText(en.empty)).toBeTruthy()
  })

  it('requires a workspace and task creation permission before staging text', () => {
    const { props, sessions, state } = fixture()
    sessions.byId = {}; sessions.ids = []
    const view = render(<OfficeHome {...props} />)
    expect(screen.getByText(en.workspaceRequired)).toBeTruthy()
    const button = screen.getByRole('button', { name: en.document }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(props.draft).not.toHaveBeenCalled()
    state.canCreate = false
    view.rerender(<OfficeHome {...props} />)
    expect(screen.getByText(en.accessRequired)).toBeTruthy()
  })

  it('orders visible work, excludes archived and child tasks, and retains rows during failures', () => {
    const { props, sessions, workspaces } = fixture()
    const rows = [row('saved'), row('running', { running: true, updatedAt: 2 }), row('child', { origin: 'subagent' }), row('archived')]
    for (const item of rows) { sessions.ids.push(item.id); sessions.byId[item.id] = item }
    const view = render(<OfficeHome {...props} useWorkspaces={select => select({ ...workspaces, archivedSessionIds: [rows[3]!.id] })} />)
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['running Running', 'saved Saved'])
    fireEvent.click(screen.getByRole('button', { name: 'running Running' }))
    expect(props.open).toHaveBeenCalledWith('running')
    view.rerender(<OfficeHome {...props} useWorkspaces={select => select({ ...workspaces, state: 'error', archivedSessionIds: [rows[3]!.id] })} />)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'saved Saved' }).disabled).toBe(true)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it.each(['completed', 'stopped', 'failed', 'blocked', 'limited', 'incomplete'] as const)(
    'shows the durable %s outcome, with live running taking precedence', (outcome) => {
      const { props, sessions } = fixture()
      const task = row('task', { projectionValues: { sessionOutcome: outcome } })
      sessions.ids.push(task.id); sessions.byId[task.id] = task
      const view = render(<OfficeHome {...props} />)
      expect(screen.getByRole('listitem').textContent).toBe(`task ${en[outcome]}`)
      sessions.byId[task.id] = { ...task, running: true }
      view.rerender(<OfficeHome {...props} />)
      expect(screen.getByRole('listitem').textContent).toBe('task Running')
    },
  )

  it('returns to the resident task and renders localized heading and branding', () => {
    const { props } = fixture()
    render(<OfficePage {...props} />)
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(props.back).toHaveBeenCalledOnce()
    cleanup()
    const chinese: Readonly<Record<string, string>> = zh
    render(<><OfficeHeading t={key => chinese[key] ?? key} /><OfficeBrand t={key => chinese[key] ?? key} /><OfficeIcon /></>)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(zh.heading)
    expect(screen.getByText(zh.brand)).toBeTruthy()
    expect(hostApply).not.toThrow()
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  })
})

it('shows the verified member in both sidebar widths and clears a revoked membership', () => {
  let change!: (value: OfficeMember | null) => void
  const unsubscribe = vi.fn()
  const account: OfficeMemberBridge = { watch(listener) { change = listener; return unsubscribe } }
  const t = fixture().props.t
  const view = render(<OfficeMemberFooter wide account={account} t={t} />)
  expect(screen.queryByRole('group')).toBeNull()
  const member = { user: 'mei', org: 'north', company: 'North Division', role: 'admin' } as const
  act(() => { change(member) })
  expect(screen.getByRole('group').textContent).toMatchInlineSnapshot('"MmeiNorth Division · Administrator"')
  view.rerender(<OfficeMemberFooter wide={false} account={account} t={t} />)
  act(() => { change({ ...member, role: 'member' }) })
  expect(screen.getByRole('group', { name: 'mei · North Division · Member' }).textContent).toBe('M')
  act(() => { change(null) })
  expect(screen.queryByRole('group')).toBeNull()
  view.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
})
