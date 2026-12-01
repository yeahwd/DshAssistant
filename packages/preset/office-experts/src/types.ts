/** Client-safe expert identities, immutable revisions and admission reports. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Stable identity retained after deletion for historical Session recovery. */
export type ExpertId = Branded<'OfficeExpertId'>

/** User-authored configuration; skill and connector references name existing installations. */
export interface ExpertDraft {
  readonly name: string
  readonly instructions: string
  readonly skills: readonly string[]
  readonly connectors: readonly string[]
  readonly files: boolean
  readonly shell: boolean
}

/** Immutable saved configuration addressed by a Session's preset id. */
export interface ExpertVersion extends ExpertDraft {
  readonly version: number
}

/** One durable expert including retained revisions and a write-conflict token. */
export interface ExpertRecord {
  readonly revision: number
  readonly enabled: boolean
  readonly deleted: boolean
  readonly versions: readonly ExpertVersion[]
}

/** Editor row with the current configuration and write-conflict token. */
export interface ExpertSummary {
  readonly id: ExpertId
  readonly revision: number
  readonly enabled: boolean
  readonly current: ExpertVersion
}

/** Dependency observations contain identifiers, never connection credentials or raw diagnostics. */
export interface ExpertDependency {
  readonly kind: 'skill' | 'connector' | 'catalog' | 'preset'
  readonly name: string
}

/** Existing installations available for this workspace. */
export interface ExpertCatalog {
  readonly skills: readonly string[]
  readonly complete: boolean
  readonly connectors: readonly { readonly name: string; readonly connected: boolean }[]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The expert is absent, deleted, disabled, or a stale version was requested for a new task. */
    'office-experts/unavailable': { readonly id: ExpertId }
    /** Reload before saving; another write has changed the expert. */
    'office-experts/conflict': { readonly id: ExpertId }
    /** The editor supplied an empty name/instruction or duplicate references. */
    'office-experts/invalid': { readonly field: 'name' | 'instructions' | 'skills' | 'connectors' }
    /** Required installations must be restored before starting or resuming execution. */
    'office-experts/dependencies': { readonly missing: readonly ExpertDependency[] }
  }
}
