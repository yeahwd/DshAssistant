/** Localized-result adapter for the generated memory Remote capability. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemoryCollection, MemoryDraft, MemoryId, MemoryScope } from '@deepseek-ai/dsh-personal-memory/types'

/** Failure categories contain no raw server diagnostics or submitted content. */
export type MemoryFailure = 'failed' | 'conflict' | 'invalid' | 'sensitive' | 'forbidden'
/** One operation's settled outcome. */
export type MemoryResult = { readonly ok: true; readonly value: MemoryCollection } | { readonly ok: false; readonly error: MemoryFailure }
/** Plain callbacks injected into the memory page. */
export interface MemoryOperations {
  /** @param scope Selected scope. @returns Current collection. */
  read(this: void, scope: MemoryScope): Promise<MemoryResult>
  /**
   * @param scope Selected scope.
   * @param revision Read revision.
   * @param draft Explicit user input.
   * @param id Existing identity; omit for creation.
   * @returns Committed collection.
   */
  save(this: void, scope: MemoryScope, revision: number, draft: MemoryDraft, id?: MemoryId): Promise<MemoryResult>
  /** @param scope Selected scope. @param revision Read revision. @param id Identity to delete. @returns Committed collection. */
  remove(this: void, scope: MemoryScope, revision: number, id: MemoryId): Promise<MemoryResult>
  /** @param scope Selected scope. @param revision Read revision. @param enabled Extraction choice. @returns Committed collection. */
  setExtraction(this: void, scope: MemoryScope, revision: number, enabled: boolean): Promise<MemoryResult>
  /** @param scope Selected scope. @param revision Read revision. @param enabled Recall choice. @returns Committed collection. */
  setEnabled(this: void, scope: MemoryScope, revision: number, enabled: boolean): Promise<MemoryResult>
}

/** Bind the generated namespace and contain transport failures.
 * @param ctx Browser plugin context.
 * @returns Memory operations without a context or service in render props.
 */
export function memoryOperations(ctx: Context): MemoryOperations {
  return {
    read: scope => settle(() => ctx.remote.personalMemory.read(scope)),
    save: (scope, revision, draft, id) => settle(() => ctx.remote.personalMemory.save(scope, revision, draft, id)),
    remove: (scope, revision, id) => settle(() => ctx.remote.personalMemory.delete(scope, revision, id)),
    setExtraction: (scope, revision, enabled) => settle(() => ctx.remote.personalMemory.setExtraction(scope, revision, enabled)),
    setEnabled: (scope, revision, enabled) => settle(() => ctx.remote.personalMemory.setEnabled(scope, revision, enabled)),
  }
}

async function settle(operation: () => Promise<RemoteResult<MemoryCollection>>): Promise<MemoryResult> {
  try {
    const result = await operation()
    if (result.ok) return result
    switch (result.error.code) {
      case 'personal-memory/conflict': return { ok: false, error: 'conflict' }
      case 'personal-memory/invalid': return { ok: false, error: 'invalid' }
      case 'personal-memory/sensitive': return { ok: false, error: 'sensitive' }
      case 'personal-memory/forbidden': return { ok: false, error: 'forbidden' }
      default: return { ok: false, error: 'failed' }
    }
  } catch (_error) {
    // Unknown transport outcomes require a reload before another write.
    return { ok: false, error: 'failed' }
  }
}
