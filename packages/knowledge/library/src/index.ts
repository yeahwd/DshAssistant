/** Owner-managed library service with replaceable storage and parser providers. */
import z from '@deepseek-ai/schemastery'
import { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { LibraryCitation, LibraryEntry, LibraryHit, LibraryParser, LibraryProvider, LibrarySearch, LibrarySourceId } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { library: Library }
}

/** Optional address of the separately authenticated team library. */
export interface Config {
  /** HTTPS library address or an IPv4 loopback HTTP address. */
  teamLibraryUrl?: string
}

/** Library management and retrieval; Remote callers must own the host. */
export default class Library extends TypertRemoteService {
  private provider: LibraryProvider | undefined
  private readonly collections = new Map<string, { provider: Pick<LibraryProvider, 'hasSources' | 'search' | 'resolve'> }>()
  private readonly parsers = new Map<string, LibraryParser>()

  static Config: z<Config> = z.object({ teamLibraryUrl: z.string() })
  private readonly teamUrl: string | null

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'library')
    const url = config.teamLibraryUrl === undefined ? null : new URL(config.teamLibraryUrl)
    if (url && (url.username || url.password || url.search || url.hash || !/^\/library\/?$/u.test(url.pathname)
      || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')))) {
      throw new Error('Expected an HTTPS or loopback team library URL ending in /library')
    }
    this.teamUrl = url?.href ?? null
  }

  /** Get the configured team library sign-in address for the local host owner.
   * @returns Address or null when the team library is not configured.
   */
  @Remote
  collaborationAddress(): Promise<string | null> {
    this.authorize()
    return Promise.resolve(this.teamUrl)
  }

  /** Whether retrieval has registered sources.
 * @param workspaceId Workspace identity.
 * @returns Whether retrieval has registered sources and an active provider. */
  hasSources(workspaceId: WorkspaceId): boolean {
    return this.provider?.hasSources(workspaceId) === true ||
      [...this.collections.values()].some(({ provider }) => provider.hasSources(workspaceId))
  }

  /** Register the sole active storage provider.
 * @param provider Storage and access implementation.
 * @returns Lifetime disposer. */
  register(provider: LibraryProvider): () => void {
    if (this.provider !== undefined) throw new Error('A library provider is already registered')
    this.provider = provider
    let active = true
    return () => { if (active) { active = false; this.provider = undefined } }
  }

  /** Add a read-only collection whose provider checks the active workspace grant on each request.
   * @param name Stable installation-owned provider name.
   * @param provider Workspace-scoped retrieval and version-aware citation reader.
   * @returns Removal of this registration and access to its outstanding citations.
   */
  registerCollection(name: string, provider: Pick<LibraryProvider, 'hasSources' | 'search' | 'resolve'>): () => void {
    if (!/^[a-z][a-z0-9-]*$/u.test(name) || this.collections.has(name)) throw new Error('Invalid or duplicate collection name')
    const registration = { provider }
    this.collections.set(name, registration)
    return () => { if (this.collections.get(name) === registration) this.collections.delete(name) }
  }

  /** Register a lossless source parser.
 * @param parser Extension-specific parser.
 * @returns Lifetime disposer. */
  registerParser(parser: LibraryParser): () => void {
    if (!/^\.[a-z0-9]+$/u.test(parser.extension) || this.parsers.has(parser.extension)) throw new Error('Invalid or duplicate library parser extension')
    this.parsers.set(parser.extension, parser)
    let active = true
    return () => { if (active) { active = false; this.parsers.delete(parser.extension) } }
  }

  /** Parse complete bounded source bytes.
 * @param extension Lowercase suffix.
 * @param bytes Bounded input.
 * @returns Parsed original text. */
  parse(extension: string, bytes: Uint8Array): string {
    const parser = this.parsers.get(extension)
    if (parser === undefined) throw new RemoteError('library/unsupported', 'No parser is available for this file type', {})
    return parser.parse(bytes)
  }

  /** Operate on current owner-accessible workspace sources.
 * @param workspaceId Selected workspace.
 * @param signal Cancellation.
 * @returns Revalidated index states. */
  @Remote
  list(workspaceId: WorkspaceId, signal: AbortSignal): Promise<readonly LibraryEntry[]> {
    this.authorize()
    return this.requireProvider().list(workspaceId, signal)
  }

  /** Import or reclassify a path without copying or modifying the original file.
   *
 * @param workspaceId Selected workspace.
 * @param path Relative path.
 * @param category User label.
 * @param signal Cancellation.
   *
 * @returns Durable registration and explicit indexing outcome.
   */
  @Remote
  importFile(workspaceId: WorkspaceId, path: string, category: string, signal: AbortSignal): Promise<LibraryEntry> {
    this.authorize()
    return this.requireProvider().importFile(workspaceId, path, category, signal)
  }

  /** Operate on current owner-accessible workspace sources.
 * @param workspaceId Selected workspace.
 * @param sourceId Registered identity.
 * @param signal Cancellation.
 * @returns Resolution after durable removal; original files and Session history remain. */
  @Remote
  delete(workspaceId: WorkspaceId, sourceId: LibrarySourceId, signal: AbortSignal): Promise<void> {
    this.authorize()
    return this.requireProvider().remove(workspaceId, sourceId, signal)
  }

  /** Operate on current owner-accessible workspace sources.
 * @param workspaceId Selected workspace.
 * @param query Literal terms.
 * @param signal Cancellation.
 * @returns Current authorized excerpts and incomplete-source notices. */
  @Remote
  search(workspaceId: WorkspaceId, query: string, signal: AbortSignal): Promise<LibrarySearch> {
    this.authorize()
    return this.searchAuthorized(workspaceId, query, signal)
  }

  private async searchAuthorized(workspaceId: WorkspaceId, query: string, signal: AbortSignal): Promise<LibrarySearch> {
    const registered = [...this.collections.entries()].filter(([, { provider }]) => provider.hasSources(workspaceId))
    if (!registered.length) return this.requireProvider().search(workspaceId, query, signal)
    const local = await this.provider?.search(workspaceId, query, signal)
    const hits = [...(local?.hits ?? [])], incomplete = [...(local?.incomplete ?? [])]
    let truncated = local?.truncated ?? false
    const grants = () => {
      signal.throwIfAborted()
      for (const [name, registration] of registered) {
        if (this.collections.get(name) !== registration || !registration.provider.hasSources(workspaceId)) throw new RemoteError('library/forbidden', 'Collection access changed', {})
      }
    }
    for (const [name, { provider }] of registered) {
      grants()
      const result = await provider.search(workspaceId, query, signal)
      const id = (source: LibrarySourceId) => `collection:${name}:${source}` as LibrarySourceId
      for (const hit of result.hits) {
        if (hit.source.workspaceId !== workspaceId || hit.source.id !== hit.citation.sourceId) throw new RemoteError('library/invalid', 'Collection citation mismatch', {})
        hits.push({ ...hit, source: { ...hit.source, id: id(hit.source.id) }, citation: { ...hit.citation, sourceId: id(hit.source.id) } })
      }
      for (const entry of result.incomplete) {
        if (entry.workspaceId !== workspaceId) throw new RemoteError('library/invalid', 'Collection workspace mismatch', {})
        incomplete.push({ ...entry, id: id(entry.id) })
      }
      truncated ||= result.truncated
    }
    grants()
    return { hits, incomplete, truncated }
  }

  /** Operate on current owner-accessible workspace sources.
 * @param workspaceId Selected workspace.
 * @param citation Version-bound locator.
 * @param signal Cancellation.
 * @returns Revalidated excerpt; stale citations reject. */
  @Remote
  resolve(workspaceId: WorkspaceId, citation: LibraryCitation, signal: AbortSignal): Promise<LibraryHit> {
    this.authorize()
    return this.resolveAuthorized(workspaceId, citation, signal)
  }

  private async resolveAuthorized(workspaceId: WorkspaceId, citation: LibraryCitation, signal: AbortSignal): Promise<LibraryHit> {
    if (!citation.sourceId.startsWith('collection:')) return this.requireProvider().resolve(workspaceId, citation, signal)
    const split = citation.sourceId.indexOf(':', 'collection:'.length)
    const name = citation.sourceId.slice('collection:'.length, split)
    const registration = this.collections.get(name)
    if (!registration?.provider.hasSources(workspaceId)) throw new RemoteError('library/forbidden', 'Collection unavailable', {})
    const original = { ...citation, sourceId: citation.sourceId.slice(split + 1) as LibrarySourceId }
    const hit = await registration.provider.resolve(workspaceId, original, signal)
    signal.throwIfAborted()
    if (this.collections.get(name) !== registration || !registration.provider.hasSources(workspaceId)) throw new RemoteError('library/forbidden', 'Collection access changed', {})
    if (hit.source.workspaceId !== workspaceId || hit.source.id !== original.sourceId ||
      hit.citation.sourceId !== original.sourceId || hit.citation.version !== original.version ||
      hit.citation.startLine !== original.startLine || hit.citation.endLine !== original.endLine) throw new RemoteError('library/changed', 'Collection citation changed', {})
    return { ...hit, source: { ...hit.source, id: citation.sourceId }, citation }
  }

  private authorize(): void {
    if (principalOf(this.ctx.invocation) !== undefined) throw new RemoteError('library/forbidden', 'Only the host owner can access the library', {})
  }

  private requireProvider(): LibraryProvider {
    if (this.provider === undefined) throw new RemoteError('library/unavailable', 'Library provider is unavailable; enable it and retry', {})
    return this.provider
  }
}
