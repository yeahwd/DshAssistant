// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ConnectorId, ConnectorAccountId, ConnectorOperationId, ConnectorView } from '@deepseek-ai/dsh-connector/types'
import { Connections } from '../src/client/Connections.tsx'
import { en } from '../src/client/locales.ts'
import type { ConnectionOperations } from '../src/client/operations.ts'

afterEach(cleanup)
function fixture() {
  const row: ConnectorView = { id: 'fixture' as ConnectorId, title: 'Connection fixture', enabled: true, status: 'ready', revocationPending: false,
    identity: { accountId: 'account' as ConnectorAccountId, label: 'Test account', scopes: ['read'] }, operations: [], pending: [] }
  const operations: ConnectionOperations = {
    list: async () => ({ ok: true, value: [row] }), connect: vi.fn<ConnectionOperations['connect']>(async () => ({ ok: true, value: undefined })),
    cancel: vi.fn<ConnectionOperations['cancel']>(async () => ({ ok: true, value: undefined })), enable: vi.fn<ConnectionOperations['enable']>(async () => ({ ok: true, value: undefined })),
    refresh: vi.fn<ConnectionOperations['refresh']>(async () => ({ ok: false, error: 'expired' })), revoke: vi.fn<ConnectionOperations['revoke']>(async () => ({ ok: false, error: 'network' })),
    reconcile: vi.fn<ConnectionOperations['reconcile']>(async () => ({ ok: true, value: 'unknown' })), subscribe: () => () => {},
  }
  const props = { operations, back: vi.fn(), mcp: vi.fn(), t: (key: keyof typeof en) => en[key] } as Parameters<typeof Connections>[0]
  return { props, operations, row }
}
it('requires revocation confirmation and retains account metadata after failure', async () => {
  const f = fixture(); render(<Connections {...f.props} />); await screen.findByText(f.row.title)
  fireEvent.click(screen.getByRole('button', { name: en.revoke })); expect(f.operations.revoke).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.keep })); expect(screen.queryByText(en.revokeHelp)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.revoke })); fireEvent.click(screen.getByRole('button', { name: en.confirm }))
  expect((await screen.findByRole('alert')).textContent).toBe(en['error.network'])
  expect(screen.getByText('Account: Test account')).toBeTruthy()
})
it('keeps unknown writes visible after checking and never invokes a submit callback', async () => {
  const f = fixture(); const id = 'receipt' as ConnectorOperationId
  f.row.pending = [{ id, connector: f.row.id, accountId: 'account' as ConnectorAccountId, operation: 'write', startedAt: 1, status: 'unknown' }]
  render(<Connections {...f.props} />); await screen.findByText(en.pending)
  fireEvent.click(screen.getByRole('button', { name: en.check }))
  await waitFor(() => { expect(f.operations.reconcile).toHaveBeenCalledWith(id) })
  expect(screen.getByText(en.pendingHelp)).toBeTruthy()
  expect(f.operations.connect).not.toHaveBeenCalled()
})
it('prevents repeated requests while pending and displays a classified refresh failure', async () => {
  const f = fixture(); const deferred = Promise.withResolvers<Awaited<ReturnType<ConnectionOperations['refresh']>>>()
  f.operations.refresh = vi.fn(() => deferred.promise)
  render(<Connections {...f.props} />); await screen.findByText(f.row.title)
  const button = screen.getByRole('button', { name: en.refresh }); fireEvent.click(button); fireEvent.click(button)
  expect(f.operations.refresh).toHaveBeenCalledTimes(1)
  deferred.resolve({ ok: false, error: 'expired' }); expect((await screen.findByRole('alert')).textContent).toBe(en['error.expired'])
})
