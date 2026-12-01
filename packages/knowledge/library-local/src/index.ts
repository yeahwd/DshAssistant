/** Workspace-confined sources with content-digest invalidation before every retrieval. */
import { createHash, randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-library'
import type {} from '@deepseek-ai/dsh-workspace'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { LibraryCitation, LibraryEntry, LibraryHit, LibraryIssue, LibraryProvider, LibrarySearch, LibrarySource, LibrarySourceId } from '@deepseek-ai/dsh-library/types'
import { libraryDomain } from './spec.ts'
import { textParser } from './parsers.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { libraryLocal: LocalLibrary }
}

/** Bounds apply to complete files and serialized search responses. */
export interface Config {
  /** Maximum registrations across all workspaces. */
  maxSources: number
  /** Maximum bytes read from one file. */
  maxFileBytes: number
  /** Maximum UTF-8 bytes in a single source line. */
  maxLineBytes: number
  /** Maximum search hits. */
  maxResults: number
  /** Maximum serialized search or citation response bytes, including metadata. */
  maxResultBytes: number
  /** Maximum query bytes. */
  maxQueryBytes: number
  /** Maximum category bytes. */
  maxCategoryBytes: number
}

interface Index { readonly version: string; readonly lines: readonly string[]; readonly folded: readonly string[] }
type Current = { readonly entry: LibrarySource & { readonly state: 'indexed'; readonly version: string }; readonly index: Index }
  | { readonly entry: LibrarySource & { readonly state: 'incomplete'; readonly issue: LibraryIssue } }

/** Local provider owns the durable registration queue and ephemeral text index. */
export default class LocalLibrary extends Service implements LibraryProvider {
  static inject = ['library', 'fs', 'workspaceRegistry', 'storageDomain']
  static Config: z<Config> = z.object({
    maxSources: z.number().step(1).min(1).required(), maxFileBytes: z.number().step(1).min(1).required(),
    maxLineBytes: z.number().step(1).min(1).required(), maxResults: z.number().step(1).min(1).required(),
    maxResultBytes: z.number().step(1).min(1).required(), maxQueryBytes: z.number().step(1).min(1).required(),
    maxCategoryBytes: z.number().step(1).min(1).required(),
  })
  private domain!: Domain<typeof libraryDomain>
  private readonly indexes = new Map<LibrarySourceId, Index>()
  private tail: Promise<unknown> = Promise.resolve()
  private stopped = false

  constructor(ctx: Context, private readonly config: Config) { super(ctx, 'libraryLocal') }

  /** Report registered sources without reading file content.
   * @param workspaceId Workspace identity.
   * @returns Whether any registrations belong to this workspace.
   */
  hasSources(workspaceId: WorkspaceId): boolean { return this.sources(workspaceId).length > 0 }

  protected async [Service.init](): Promise<void> {
    this.domain = await this.ctx.storageDomain.open(libraryDomain)
    const parsers: Array<() => void> = []
    let unregister: (() => void) | undefined
    try {
      for (const extension of ['.txt', '.md', '.csv', '.json']) parsers.push(this.ctx.library.registerParser(textParser(extension)))
      unregister = this.ctx.library.register(this)
    } catch (error) {
      for (const dispose of parsers.reverse()) dispose()
      await this.domain.close()
      throw error
    }
    this.ctx.effect(() => async () => {
      this.stopped = true
      unregister()
      try { await this.tail } finally {
        for (const dispose of parsers.reverse()) dispose()
        this.indexes.clear()
        await this.domain.close()
      }
    }, 'library provider and pending reads')
  }

  /** Revalidate the current registrations.
   * @param workspaceId Selected workspace.
   * @param signal Caller cancellation.
   * @returns Current indexed or incomplete states.
   */
  list(workspaceId: WorkspaceId, signal: AbortSignal): Promise<readonly LibraryEntry[]> {
    return this.enqueue(signal, async () => {
      this.workspace(workspaceId)
      const entries: LibraryEntry[] = []
      for (const source of this.sources(workspaceId)) entries.push((await this.current(source, signal)).entry)
      this.bound(entries)
      return entries
    })
  }

  /** Register a path or update its category without changing the original file.
   * @param workspaceId Selected workspace.
   * @param path Relative file path.
   * @param category User label.
   * @param signal Caller cancellation.
   * @returns Durable registration and indexing outcome.
   */
  importFile(workspaceId: WorkspaceId, path: string, category: string, signal: AbortSignal): Promise<LibraryEntry> {
    return this.enqueue(signal, async () => {
      this.workspace(workspaceId)
      const normalized = this.path(path)
      if (Buffer.byteLength(category) > this.config.maxCategoryBytes || category.includes('\0')) throw new RemoteError('library/invalid', 'Category is too long or invalid', {})
      const existing = this.sources(workspaceId).find(source => source.path === normalized)
      if (existing === undefined && this.domain.table('sources').size >= this.config.maxSources) throw new RemoteError('library/too-large', 'Library source limit reached; remove a source first', {})
      const source: LibrarySource = {
        id: existing?.id ?? randomUUID() as LibrarySourceId, workspaceId, path: normalized, category: category.trim(),
      }
      const result = await this.current(source, signal)
      this.bound(result.entry)
      signal.throwIfAborted()
      await this.domain.table('sources').put(source.id, source)
      return result.entry
    })
  }

  /** Remove only the selected registration.
   * @param workspaceId Selected workspace.
   * @param sourceId Registration identity.
   * @param signal Caller cancellation.
   * @returns Resolution after the registration is durably removed.
   */
  remove(workspaceId: WorkspaceId, sourceId: LibrarySourceId, signal: AbortSignal): Promise<void> {
    return this.enqueue(signal, async () => {
      this.source(workspaceId, sourceId)
      await this.domain.table('sources').delete(sourceId)
      this.indexes.delete(sourceId)
    })
  }

  /** Reauthorize and reread each source before searching its current index.
   * @param workspaceId Selected workspace.
   * @param query Literal keywords.
   * @param signal Caller cancellation.
   * @returns Bounded current hits with explicit incomplete sources.
   */
  search(workspaceId: WorkspaceId, query: string, signal: AbortSignal): Promise<LibrarySearch> {
    return this.enqueue(signal, async () => {
      this.workspace(workspaceId)
      if (!query.trim() || query.includes('\0') || Buffer.byteLength(query) > this.config.maxQueryBytes) throw new RemoteError('library/invalid', 'Enter a shorter nonempty search query', {})
      const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/u)
      const hits: LibraryHit[] = []
      const incomplete: LibraryEntry[] = []
      let truncated = false
      for (const source of this.sources(workspaceId)) {
        const current = await this.current(source, signal)
        if (!('index' in current)) { incomplete.push(current.entry); continue }
        const { index } = current
        for (const [offset, line] of index.folded.entries()) {
          if (!terms.every(term => line.includes(term))) continue
          if (hits.length >= this.config.maxResults) { truncated = true; continue }
          const hit = this.hit(source, index, offset + 1)
          if (Buffer.byteLength(JSON.stringify({ hits: [...hits, hit], incomplete, truncated: true })) > this.config.maxResultBytes) {
            truncated = true; continue
          }
          hits.push(hit)
        }
      }
      const result = { hits, incomplete, truncated }
      this.bound(result)
      return result
    })
  }

  /** Revalidate a citation against current bytes and access.
   * @param workspaceId Selected workspace.
   * @param citation Previously returned version and line.
   * @param signal Caller cancellation.
   * @returns Current exact excerpt; stale or inaccessible citations reject.
   */
  resolve(workspaceId: WorkspaceId, citation: LibraryCitation, signal: AbortSignal): Promise<LibraryHit> {
    return this.enqueue(signal, async () => {
      const source = this.source(workspaceId, citation.sourceId)
      const current = await this.current(source, signal)
      if (!('index' in current)) throw new RemoteError(`library/${current.entry.issue}`, 'Source cannot be read; refresh the library', {})
      if (citation.version !== current.index.version) throw new RemoteError('library/changed', 'Source has changed; search again for a current citation', {})
      if (!Number.isSafeInteger(citation.startLine) || citation.startLine < 1 || citation.endLine !== citation.startLine || citation.startLine > current.index.lines.length) throw new RemoteError('library/invalid', 'Invalid source line range', {})
      const hit = this.hit(source, current.index, citation.startLine)
      this.bound(hit)
      return hit
    })
  }

  private hit(source: LibrarySource, index: Index, line: number): LibraryHit {
    const text = index.lines[line - 1]
    if (text === undefined) throw new RemoteError('library/invalid', 'Source line is unavailable', {})
    return { source, citation: { sourceId: source.id, version: index.version, startLine: line, endLine: line }, text }
  }

  private workspace(id: WorkspaceId) {
    const workspace = this.ctx.workspaceRegistry.get(id)
    if (workspace === undefined) throw new RemoteError('library/forbidden', 'Workspace is unavailable', {})
    return workspace
  }

  private sources(id: WorkspaceId): LibrarySource[] { return [...this.domain.table('sources').entries()].map(([, source]) => source).filter(source => source.workspaceId === id) }

  private source(workspaceId: WorkspaceId, id: LibrarySourceId): LibrarySource {
    this.workspace(workspaceId)
    const source = this.domain.table('sources').get(id)
    if (source === undefined || source.workspaceId !== workspaceId) throw new RemoteError('library/missing', 'Source is not registered in this workspace', {})
    return source
  }

  private path(path: string): string {
    if (!path || path.includes('\0') || path.includes('\\') || path.startsWith('/') || /^[a-z][a-z\d+.-]*:/iu.test(path)) throw new RemoteError('library/forbidden', 'Select a relative file path inside the workspace', {})
    const normalized = posix.normalize(path)
    if (normalized === '..' || normalized.startsWith('../')) throw new RemoteError('library/forbidden', 'Source is outside the workspace', {})
    return normalized
  }

  private async current(source: LibrarySource, signal: AbortSignal): Promise<Current> {
    try {
      const workspace = this.workspace(source.workspaceId)
      const path = this.path(source.path)
      const fs = this.ctx.fs
      const root = await fs.resolve(workspace.path, { signal })
      const locate = async () => {
        const target = await fs.resolve(path, { cwd: workspace.path, signal })
        if (!fs.contains(root, target)) throw new RemoteError('library/forbidden', 'Source is outside the workspace', {})
        const info = await fs.stat(target, signal)
        if (info === undefined) throw new RemoteError('library/missing', 'Source file is missing', {})
        if (info.type !== 'file') throw new RemoteError('library/invalid', 'Source is not a regular file', {})
        return { target, info }
      }
      const before = await locate()
      // Every request reads through the composed filesystem before using cached text.
      const bytes = await fs.readBytes(before.target, signal, this.config.maxFileBytes)
      const after = await locate()
      if (before.info.version !== after.info.version || before.target.targetKey !== after.target.targetKey) throw new RemoteError('library/changed', 'Source changed during indexing; retry', {})
      const version = createHash('sha256').update(bytes).digest('hex')
      const text = this.ctx.library.parse(posix.extname(path).toLowerCase(), bytes)
      let index = this.indexes.get(source.id)
      if (index?.version !== version) {
        const lines = text.split(/\r\n|\n|\r/u)
        if (lines.some(line => Buffer.byteLength(line) > this.config.maxLineBytes)) throw new RemoteError('library/too-large', 'A source line exceeds the indexing limit', {})
        index = { version, lines, folded: lines.map(line => line.normalize('NFKC').toLowerCase()) }
        signal.throwIfAborted()
        this.indexes.set(source.id, index)
      }
      return { entry: { ...source, state: 'indexed', version }, index }
    } catch (error) {
      this.indexes.delete(source.id)
      signal.throwIfAborted()
      const issue = issueOf(error)
      if (issue === undefined) throw error
      return { entry: { ...source, state: 'incomplete', issue } }
    }
  }

  private bound(value: unknown): void {
    if (Buffer.byteLength(JSON.stringify(value)) > this.config.maxResultBytes) throw new RemoteError('library/too-large', 'Library result exceeds the response limit; reduce the source count or query', {})
  }

  private enqueue<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
    if (this.stopped) return Promise.reject(new RemoteError('library/unavailable', 'Library is stopping', {}))
    const run = this.tail.then(async () => { signal.throwIfAborted(); return operation() })
    this.tail = run.catch((_error: unknown) => {
      // Each caller receives its failure; independent requests remain usable.
    })
    return run
  }
}

function issueOf(error: unknown): LibraryIssue | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  switch (error.code) {
    case 'library/missing': case 'ENOENT': case 'FS_NOT_FOUND': return 'missing'
    case 'library/forbidden': case 'EACCES': case 'EPERM': case 'FS_PERMISSION_DENIED': case 'FS_SANDBOX_DENIED': return 'forbidden'
    case 'library/unsupported': return 'unsupported'
    case 'library/invalid': case 'FS_NOT_REGULAR_FILE': return 'invalid'
    case 'library/too-large': case 'FS_TOO_LARGE': return 'too-large'
    case 'library/changed': return 'changed'
    default: return undefined
  }
}
