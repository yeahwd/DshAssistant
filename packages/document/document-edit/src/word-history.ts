/** Decisions on Word working copies and receipts for immutable sibling files. */
import { z } from 'zod'
import type { WordBookmarkId, WordCopyId } from './types.ts'

interface WordRevision { path: string; version: string }
/** A Word suggestion or copy-publication fact. Approval authorizes an engine command. */
export type WordRecord =
  | WordRevision & { kind: 'proposed'; key: WordCopyId; bookmark: WordBookmarkId; before: string; after: string }
  | WordRevision & { kind: 'decision'; key: WordCopyId; bookmark: WordBookmarkId; accept: boolean }
  | WordRevision & { kind: 'export-intent' | 'exported'; destination: string; sha256: string }

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Owner review decisions and guarded Word export receipts. */
    'document-edit/word': WordRecord
    /** Selected slide drawing changes, owner decisions and PPTX publication receipts. */
    'document-edit/presentation': WordRecord
    /** Named range proposals, owner decisions and XLSX publication receipts. */
    'document-edit/workbook': WordRecord
  }
}

/** The latest proposal per source file. Working-copy grants never enter checkpoints. */
export const wordReviewsSchema = z.record(z.string(), z.object({
  key: z.string(), bookmark: z.string(), version: z.string(), after: z.string(),
}))
/** Reviewable proposals by source path. */
export type WordReviews = z.infer<typeof wordReviewsSchema>

/**
 * Recover outstanding reviews without replaying file or editor actions.
 * @param state Current outstanding proposals.
 * @param entry Next edit fact.
 * @returns Updated proposals by source path.
 */
export function replayWord(state: WordReviews, entry: WordRecord): WordReviews {
  if (entry.kind === 'proposed') {
    const { key, bookmark, version, after } = entry
    return { ...state, [entry.path]: { key, bookmark, version, after } }
  }
  if (entry.kind === 'decision' && state[entry.path]?.bookmark === entry.bookmark && state[entry.path]?.key === entry.key) {
    return Object.fromEntries(Object.entries(state).filter(([path]) => path !== entry.path))
  }
  return state
}
