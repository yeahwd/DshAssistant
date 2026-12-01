/** Library resource addresses resolve immutable citations through current access checks. */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { LibraryHit, LibrarySourceId } from '@deepseek-ai/dsh-library/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { library: LibraryHit }
}

/** Address a selected citation and revalidation generation.
 * @param hit Version-bound result.
 * @param refresh Explicit revalidation identity.
 * @returns Resource address. */
export function citationAddress(hit: LibraryHit, refresh: number): string {
  const c = hit.citation
  return `dsh-resource://library/${encodeURIComponent(hit.source.workspaceId)}/${encodeURIComponent(c.sourceId)}/${c.version}/${c.startLine}?refresh=${refresh}`
}

/** Resolve citations through the shared resource model.
 * @param ctx Generated Remote owner.
 * @returns One-shot citation provider; reopen explicitly to revalidate. */
export function libraryResource(ctx: Context): ResourceProvider<'library'> {
  return { protocol: 'library', async *open(address, { signal }) {
    try {
      const url = new URL(address)
      const parts = url.pathname.split('/').slice(1).map(decodeURIComponent)
      const [workspaceId, sourceId, version, lineText] = parts
      if (url.protocol !== 'dsh-resource:' || url.hostname !== 'library' || parts.length !== 4
        || !workspaceId || !sourceId || version === undefined || lineText === undefined
        || !/^[a-f\d]{64}$/u.test(version) || !/^\d+$/u.test(lineText)) throw new Error('Invalid citation address')
      const line = Number(lineText)
      const result = await ctx.remote.library.resolve(workspaceId as WorkspaceId, {
        sourceId: sourceId as LibrarySourceId, version, startLine: line, endLine: line,
      }, signal)
      if (!signal.aborted) yield result
    } catch (_error) {
      // The resource owner reports failure without retaining an unverified excerpt in the page.
      if (!signal.aborted) yield { ok: false, error: new RemoteError('library/unavailable', 'Citation could not be verified', {}) }
    }
  } }
}
