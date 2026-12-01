/** Library provider operations and version-bound source citations. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Stable identity of one imported source. */
export type LibrarySourceId = Branded<'LibrarySourceId'>
/** Failures that leave a source unavailable for retrieval. */
export type LibraryIssue = 'missing' | 'forbidden' | 'unsupported' | 'invalid' | 'too-large' | 'changed' | 'unavailable'
/** Durable source registration; file content remains in the original file. */
export interface LibrarySource {
  readonly id: LibrarySourceId
  readonly workspaceId: WorkspaceId
  readonly path: string
  readonly category: string
}
/** Current indexing result, rechecked when listing or searching. */
export type LibraryEntry = LibrarySource & ({ readonly state: 'indexed'; readonly version: string } | { readonly state: 'incomplete'; readonly issue: LibraryIssue })
/** Exact source version and one-based inclusive line range. */
export interface LibraryCitation {
  readonly sourceId: LibrarySourceId
  readonly version: string
  readonly startLine: number
  readonly endLine: number
}
/** One authorized excerpt and its original source identity. */
export interface LibraryHit {
  readonly source: LibrarySource
  readonly citation: LibraryCitation
  readonly text: string
}
/** An incomplete index is distinct from an exhaustive no-match result. */
export interface LibrarySearch {
  readonly hits: readonly LibraryHit[]
  readonly incomplete: readonly LibraryEntry[]
  readonly truncated: boolean
}
/** Parser output retains original text line numbers. Parsers reject unsupported or corrupt bytes. */
export interface LibraryParser {
  /** Lowercase extension including its dot. */
  readonly extension: string
  /**
 * @param bytes Complete bounded input.
 * @returns Original decoded text, without line reordering. */
  parse(bytes: Uint8Array): string
}
/** Provider owns authorization before reading, durable registration and freshness checks. */
export interface LibraryProvider {
  /**
 * @param workspaceId Workspace identity.
 * @returns Whether this provider has registered sources; no file text is read. */
  hasSources(workspaceId: WorkspaceId): boolean
  /**
 * @param workspaceId Existing workspace.
 * @param signal Cancellation.
 * @returns Revalidated source states. */
  list(workspaceId: WorkspaceId, signal: AbortSignal): Promise<readonly LibraryEntry[]>
  /**
 * @param workspaceId Existing workspace.
 * @param path Relative source path.
 * @param category User label.
 * @param signal Cancellation.
 * @returns Durable registration and current index state. */
  importFile(workspaceId: WorkspaceId, path: string, category: string, signal: AbortSignal): Promise<LibraryEntry>
  /**
 * @param workspaceId Owning workspace.
 * @param sourceId Registered identity.
 * @param signal Cancellation.
 * @returns Resolution after removing registration, never the original file. */
  remove(workspaceId: WorkspaceId, sourceId: LibrarySourceId, signal: AbortSignal): Promise<void>
  /**
 * @param workspaceId Owning workspace.
 * @param query Literal search terms.
 * @param signal Cancellation.
 * @returns Fresh bounded excerpts; incomplete sources are explicit. */
  search(workspaceId: WorkspaceId, query: string, signal: AbortSignal): Promise<LibrarySearch>
  /**
 * @param workspaceId Owning workspace.
 * @param citation Previously returned locator.
 * @param signal Cancellation.
 * @returns Exact excerpt after reauthorization and version validation. */
  resolve(workspaceId: WorkspaceId, citation: LibraryCitation, signal: AbortSignal): Promise<LibraryHit>
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Source is no longer registered or present. */
    'library/missing': Record<string, never>
    /** Caller or source path is not authorized. */
    'library/forbidden': Record<string, never>
    /** No parser accepts this file type. */
    'library/unsupported': Record<string, never>
    /** Input or source data is invalid. */
    'library/invalid': Record<string, never>
    /** Configured capacity or complete response limit exceeded. */
    'library/too-large': Record<string, never>
    /** Source content changed; repeat the search. */
    'library/changed': Record<string, never>
    /** The selected library provider is not active. */
    'library/unavailable': Record<string, never>
  }
}
