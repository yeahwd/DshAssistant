/** Managed instruction identities, saved versions and owner-facing catalog. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SkillDefinition } from '@deepseek-ai/dsh-skill'

/** Stable library identity, independent of the skill's invocation name. */
export type OfficeSkillId = Branded<'OfficeSkillId'>
/** Executables and selected plugin bundles required on this Host. */
export interface SkillRequirements { readonly commands: readonly string[]; readonly bundles: readonly string[] }
/** Immutable imported files with a monotonically increasing library version. */
export interface OfficeSkillVersion {
  readonly version: number
  readonly directory: string
  readonly definition: SkillDefinition
  readonly requirements: SkillRequirements
}
/** Durable metadata; removal retains versions and their resource directories. */
export interface OfficeSkillRecord {
  readonly revision: number
  readonly enabled: boolean
  readonly deleted: boolean
  readonly versions: readonly OfficeSkillVersion[]
}
/** Static indicator with a file and line, never an execution approval. */
export interface SkillFinding {
  readonly kind: 'executable' | 'policy' | 'secrets' | 'network' | 'destructive'
  readonly path: string
  readonly line: number
}
/** Inspection of a copied bundle before any durable installation. */
export interface SkillInspection {
  readonly name: string
  readonly description: string
  readonly requirements: SkillRequirements
  readonly problems: readonly SkillProblem[]
  readonly findings: readonly SkillFinding[]
}
/** Retained instruction revision for owner review. */
export interface SkillHistoryEntry { readonly version: number; readonly content: string; readonly requirements: SkillRequirements }
/** A failed prerequisite, including damaged saved files. */
export interface SkillProblem { readonly kind: 'command' | 'bundle' | 'files' | 'shadowed'; readonly name: string }
/** Catalog row; unmanaged sources are read-only and have no installed library version. */
export interface OfficeSkillRow {
  readonly name: string
  readonly description: string
  readonly provider: string
  readonly id?: OfficeSkillId
  readonly revision?: number
  readonly version?: number
  readonly enabled: boolean
  readonly available: boolean
  readonly problems: readonly SkillProblem[]
}
/** A complete or partial observation of the selected workspace's skill catalog. */
export interface OfficeSkillCatalog { readonly rows: readonly OfficeSkillRow[]; readonly complete: boolean }

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** The managed library committed a mutation.
     * @mode emit
     * @param change Changed library identity.
     */
    'office-skills/changed'(change: { readonly id: OfficeSkillId }): void
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Invalid instruction bundle, limits, or unsupported dependency metadata. */
    'office-skills/invalid': { readonly reason: string }
    /** Another editor changed this skill; reload before retrying. */
    'office-skills/conflict': { readonly id: OfficeSkillId }
    /** Removed or unknown library record. */
    'office-skills/unavailable': { readonly id: OfficeSkillId }
    /** A different skill already owns the invocation name. */
    'office-skills/duplicate': { readonly name: string }
  }
}
