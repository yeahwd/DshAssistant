/** Client-safe, explicit personal and workspace memory records. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Identity of a saved fact or candidate, stable across corrections. */
export type MemoryId = Branded<'PersonalMemoryId'>

/** Personal facts belong to this Harness home; workspace facts belong to one registry identity. */
export type MemoryScope = { readonly kind: 'personal' } | { readonly kind: 'workspace'; readonly workspaceId: WorkspaceId }

/** A topic identifies the fact to supersede; text is factual data, never a credential reference. */
export interface MemoryDraft {
  readonly topic: string
  readonly text: string
  readonly enabled: boolean
}

/** Only the latest fact is stored; historical requests retain their own snapshots. */
export interface MemoryEntry extends MemoryDraft {
  readonly id: MemoryId
  readonly revision: number
  /** Extracted candidate awaiting explicit owner confirmation; never recalled while true. */
  readonly pending?: boolean | undefined
}

/** One atomic scope document and its optimistic concurrency token. */
export interface MemoryCollection {
  readonly revision: number
  readonly enabled: boolean
  /** Absent in older documents means disabled. */
  readonly extractionEnabled?: boolean | undefined
  readonly entries: readonly MemoryEntry[]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Reload this scope before retrying an edit. */
    'personal-memory/conflict': Record<string, never>
    /** Input is blank, too large, duplicated, or exceeds the configured capacity. */
    'personal-memory/invalid': Record<string, never>
    /** Content resembles credentials or contains a configured credential value; nothing was written. */
    'personal-memory/sensitive': Record<string, never>
    /** Only the local Harness owner can manage memories. */
    'personal-memory/forbidden': Record<string, never>
  }
}
