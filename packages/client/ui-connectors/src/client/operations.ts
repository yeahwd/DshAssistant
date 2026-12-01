/** Typed connection management callbacks with safe failure classifications. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { ConnectorId, ConnectorOperationId, ConnectorView, ConnectorFailure } from '@deepseek-ai/dsh-connector/types'
/** Settled UI request without raw provider diagnostics. */
export type ConnectionResult<T> = { ok: true; value: T } | { ok: false; error: ConnectorFailure }
/** Browser operations; components receive no Host services. */
export interface ConnectionOperations {
  /** @returns Current public account metadata. */
  list(this: void): Promise<ConnectionResult<ConnectorView[]>>
  /** @param id Provider identity.
   * @returns Attempt admission.
   */
  connect(this: void, id: ConnectorId): Promise<ConnectionResult<void>>
  /** @param id Provider identity.
   * @returns Cancellation acknowledgement.
   */
  cancel(this: void, id: ConnectorId): Promise<ConnectionResult<void>>
  /** @param id Provider identity.
   * @param enabled New local intent.
   * @returns Commit acknowledgement.
   */
  enable(this: void, id: ConnectorId, enabled: boolean): Promise<ConnectionResult<void>>
  /** @param id Provider identity.
   * @returns Refresh acknowledgement.
   */
  refresh(this: void, id: ConnectorId): Promise<ConnectionResult<void>>
  /** @param id Provider identity.
   * @returns Confirmed revocation.
   */
  revoke(this: void, id: ConnectorId): Promise<ConnectionResult<void>>
  /** @param id Durable receipt identity.
   * @returns External outcome, without resubmission.
   */
  reconcile(this: void, id: ConnectorOperationId): Promise<ConnectionResult<'succeeded' | 'absent' | 'unknown'>>
  /** @param callback State invalidation.
   * @returns Unsubscribe function.
   */
  subscribe(this: void, callback: () => void): () => void
}
/** Bind the owner Remote and its metadata invalidations.
 * @param ctx Client context.
 * @returns Safe management operations.
 */
export function connectionOperations(ctx: Context): ConnectionOperations {
  return {
    list: () => settle(() => ctx.remote.connectors.list()), connect: id => settle(() => ctx.remote.connectors.connect(id)),
    cancel: id => settle(() => ctx.remote.connectors.cancel(id)),
    enable: (id, enabled) => settle(() => ctx.remote.connectors.setEnabled(id, enabled)),
    refresh: id => settle(() => ctx.remote.connectors.refresh(id)), revoke: id => settle(() => ctx.remote.connectors.revoke(id)),
    reconcile: id => settle(() => ctx.remote.connectors.reconcile(id)), subscribe: callback => ctx.remote.$on('connectors/changed', callback),
  }
}
async function settle<T>(operation: () => Promise<RemoteResult<T>>): Promise<ConnectionResult<T>> {
  try {
    const result = await operation()
    return result.ok ? result : { ok: false, error: result.error.code === 'connectors/failed' ? result.error.details.kind : 'network' }
  } catch (_error) {
    // A lost connection leaves remote outcome unknown; the owner retains write receipts.
    return { ok: false, error: 'network' }
  }
}
