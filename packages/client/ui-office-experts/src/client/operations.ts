/** Narrow, localized-result operations over the expert and Session Remote APIs. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult, WorkspaceId, SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ExpertCatalog, ExpertDraft, ExpertSummary, ExpertDependency } from '@deepseek-ai/dsh-office-experts/types'

/** Classified UI failure; dependency identifiers remain visible without raw server messages. */
export interface ExpertFailure {
  readonly kind: 'failed' | 'conflict' | 'unavailable' | 'invalid' | 'dependencies'
  readonly missing: readonly ExpertDependency[]
}

/** One operation's settled result. */
export type ExpertResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ExpertFailure }

/** Data and actions bound to the plugin; no host services enter rendering props. */
export interface ExpertOperations {
  /** @returns Current experts. */
  list(this: void): Promise<ExpertResult<ExpertSummary[]>>
  /** @param workspaceId Existing workspace. @returns Installed capabilities. */
  catalog(this: void, workspaceId: WorkspaceId | undefined): Promise<ExpertResult<ExpertCatalog>>
  /** @param draft New configuration. @param row Existing row when editing. @returns Saved version. */
  save(this: void, draft: ExpertDraft, row?: ExpertSummary): Promise<ExpertResult<ExpertSummary>>
  /** @param row Current row. @returns Row with toggled launch availability. */
  toggle(this: void, row: ExpertSummary): Promise<ExpertResult<ExpertSummary>>
  /** @param row Current row. @returns Durable deletion acknowledgement. */
  remove(this: void, row: ExpertSummary): Promise<ExpertResult<void>>
  /** @param row Current row. @param workspaceId Task workspace. @returns Created task identity. */
  start(this: void, row: ExpertSummary, workspaceId: WorkspaceId): Promise<ExpertResult<SessionId>>
}

/** Bind expert actions and classify failures without exposing raw diagnostics.
 * @param ctx Browser plugin context.
 * @returns UI operations.
 */
export function expertOperations(ctx: Context): ExpertOperations {
  return {
    list: () => settle(() => ctx.remote.officeExperts.list()),
    catalog: workspaceId => settle(() => ctx.remote.officeExperts.catalog(workspaceId)),
    save: (draft, row) => settle(() => row === undefined
      ? ctx.remote.officeExperts.create(draft) : ctx.remote.officeExperts.save(row.id, row.revision, draft)),
    toggle: row => settle(() => ctx.remote.officeExperts.setEnabled(row.id, row.revision, !row.enabled)),
    remove: row => settle(() => ctx.remote.officeExperts.delete(row.id, row.revision)),
    async start(row, workspaceId) {
      const prepared = await settle(() => ctx.remote.officeExperts.prepare(row.id, row.revision, workspaceId))
      if (!prepared.ok) return prepared
      const created = await settle(() => ctx.remote.session.create({ agentPreset: prepared.value, workspaceId }))
      return created.ok ? { ok: true, value: created.value.sessionId } : created
    },
  }
}

async function settle<T>(operation: () => Promise<RemoteResult<T>>): Promise<ExpertResult<T>> {
  try {
    const result = await operation()
    if (result.ok) return result
    switch (result.error.code) {
      case 'office-experts/conflict': return { ok: false, error: { kind: 'conflict', missing: [] } }
      case 'office-experts/unavailable': return { ok: false, error: { kind: 'unavailable', missing: [] } }
      case 'office-experts/invalid': return { ok: false, error: { kind: 'invalid', missing: [] } }
      case 'office-experts/dependencies': return { ok: false, error: { kind: 'dependencies', missing: result.error.details.missing } }
      default: return { ok: false, error: { kind: 'failed', missing: [] } }
    }
  } catch (_error) {
    // Transport failures retain the current editor state and offer retry.
    return { ok: false, error: { kind: 'failed', missing: [] } }
  }
}
