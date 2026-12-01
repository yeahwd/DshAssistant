/** Versioned Markdown editor wire values. Offsets count UTF-16 units in the LF-normalized editor. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Host-issued identity of one proposed replacement. */
export type ProposalId = Branded<'DocumentEditProposalId'>

/** Difference shown for one selection, with its exact source revision. */
export interface EditProposal {
  id: ProposalId
  version: string
  start: number
  end: number
  before: string
  after: string
}

/** Contents and applicable actions from one observed file version. */
export interface EditSnapshot {
  text: string
  version: string
  proposal: EditProposal | null
  canUndo: boolean
  canRedo: boolean
}

/** Raw splice in the original text, including its exact line endings. */
export interface TextChange { offset: number; before: string; after: string }

/** A text format with a lossless mapping between the editor and source file. */
export interface DocumentEditProvider {
  readonly extensions: readonly string[]
  /**
   * Map between the displayed document and its source.
   * @param raw Complete decoded file.
   * @returns Text displayed by the editor.
   */
  display(raw: string): string
  /**
   * Map between the displayed document and its source.
   * @param raw Complete source.
   * @param start First selected unit.
   * @param end Exclusive end.
   * @param replacement Proposed text.
   * @returns Exact file splice.
   */
  replace(raw: string, start: number, end: number, replacement: string): TextChange
}

import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'document-edit/conflict': Record<string, never>
    'document-edit/forbidden': Record<string, never>
    'document-edit/history-unavailable': Record<string, never>
    'document-edit/invalid-selection': Record<string, never>
    'document-edit/invalid-text': Record<string, never>
    'document-edit/read-only': Record<string, never>
    'document-edit/review-changed': Record<string, never>
    'document-edit/too-large': Record<string, never>
    'document-edit/unavailable': Record<string, never>
    'document-edit/unsupported-presentation': Record<string, never>
    'document-edit/unsupported-workbook': Record<string, never>
    'document-edit/unsupported': Record<string, never>
    'document-edit/written-history-uncertain': Record<string, never>
  }
}

/** Random identity of a single engine working copy. */
export type WordCopyId = Branded<'WordCopyId'>

/** Named selection created inside one Word document. */
export type WordBookmarkId = Branded<'WordBookmarkId'>

/** Signed working-copy configuration for the trusted private editor. */
export interface WordLaunch {
  key: WordCopyId
  version: string
  editorOrigin: string
  configJson: string
  slideLimits?: { elements: number; bytes: number }
  maxRangeCells?: number
  requestTimeoutMs: number
  expiresAt: number
}

/** Source revision and guarded sibling creation owned by the Session filesystem. */
export interface WordSource {
  readonly path: string
  readonly fileType?: 'docx' | 'xlsx' | 'pptx'
  readonly previewOnly?: boolean
  readonly title: string
  readonly version: string
  readonly owner: SessionId
  read(signal: AbortSignal): Promise<Uint8Array>
  check(signal: AbortSignal): Promise<void>
  readCopy?(digest: string, signal: AbortSignal): Promise<Uint8Array>
  publish(bytes: Uint8Array, suffix: string, signal: AbortSignal): Promise<void>
}

/** Private editor provider registered for the lifetime of its delivery routes. */
export interface WordProvider {
  readonly maxFileBytes: number
  readonly maxSlideElements?: number
  latestSlideExport?(key: WordCopyId): string | null
  readonly maxRangeCells?: number
  latestWorkbookExport?(key: WordCopyId): string | null
  open(source: WordSource, signal: AbortSignal): Promise<WordLaunch>
  check(owner: SessionId, key: WordCopyId, signal: AbortSignal): Promise<WordSource>
  abandon(owner: SessionId, key: WordCopyId): Promise<void>
}

export type { WorkbookCell, WorkbookSelection, WorkbookValue } from './workbook.ts'
export type { SlideItem, SlidePatch, SlideSelection } from './presentation.ts'
