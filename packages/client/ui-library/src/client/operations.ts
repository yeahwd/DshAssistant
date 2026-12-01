/** Generated library Remote operations with transport-failure containment. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult, WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { LibraryEntry, LibrarySearch, LibrarySourceId } from '@deepseek-ai/dsh-library/types'

/** Local operation result never exposes raw provider diagnostics. */
export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false }
/** Plain page callbacks, derived from the generated operations. */
export interface LibraryOperations {
  /** Get the configured team library.
   * @returns The authenticated landing page or null.
   */
  collaborationAddress(this: void): Promise<Result<string | null>>
  /**
 * @param workspaceId Selected project.
 * @returns Current source states. */
  list(this: void, workspaceId: WorkspaceId): Promise<Result<readonly LibraryEntry[]>>
  /**
 * @param workspaceId Selected project.
 * @param path Relative source.
 * @param category User label.
 * @returns Index state after registration. */
  importFile(this: void, workspaceId: WorkspaceId, path: string, category: string): Promise<Result<LibraryEntry>>
  /**
 * @param workspaceId Selected project.
 * @param id Source identity.
 * @returns Removal outcome. */
  remove(this: void, workspaceId: WorkspaceId, id: LibrarySourceId): Promise<Result<void>>
  /**
 * @param workspaceId Selected project.
 * @param query Keywords.
 * @returns Fresh excerpts. */
  search(this: void, workspaceId: WorkspaceId, query: string): Promise<Result<LibrarySearch>>
  /**
 * @param query Keywords.
 * @returns Accessible conversation hits. */
  sessions(this: void, query: string): ReturnType<ISessions['search']>
}

/** Bind generated operations to page callbacks.
 * @param ctx Browser context.
 * @param sessions Existing session search service.
 * @returns Safe callbacks. */
export function libraryOperations(ctx: Context, sessions: ISessions): LibraryOperations {
  return {
    collaborationAddress: () => settle(() => ctx.remote.library.collaborationAddress()),
    list: id => settle(() => ctx.remote.library.list(id)),
    importFile: (id, path, category) => settle(() => ctx.remote.library.importFile(id, path, category)),
    remove: (id, sourceId) => settle(() => ctx.remote.library.delete(id, sourceId)),
    search: (id, query) => settle(() => ctx.remote.library.search(id, query)),
    sessions: query => sessions.search(query, new AbortController().signal),
  }
}

async function settle<T>(operation: () => Promise<RemoteResult<T>>): Promise<Result<T>> {
  try { const result = await operation(); return result.ok ? result : { ok: false } }
  catch (_error) { /* An unknown transport outcome is displayed as failure and requires refresh. */ return { ok: false } }
}
