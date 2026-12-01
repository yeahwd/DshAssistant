/** UI operations over the generated skill library Remote. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult, WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { OfficeSkillCatalog, OfficeSkillId, SkillInspection, SkillHistoryEntry } from '@deepseek-ai/dsh-office-skills/types'

/** Localized failure kinds preserve the current editor on unknown outcomes. */
export type SkillFailure = 'failed' | 'invalid' | 'conflict' | 'unavailable' | 'duplicate'
/** Settled management result. */
export type SkillResult<T> = { ok: true; value: T } | { ok: false; error: SkillFailure }
/** Browser callbacks; components never receive services. */
export interface SkillOperations {
  /** @param path Host bundle path. @returns Static findings without installation. */
  inspect(this: void, path: string): Promise<SkillResult<SkillInspection>>
  /** @param id Managed identity. @returns Retained instruction versions. */
  history(this: void, id: OfficeSkillId): Promise<SkillResult<readonly SkillHistoryEntry[]>>
  /** @param workspace Selected workspace. @returns Current catalog. */
  list(this: void, workspace?: WorkspaceId): Promise<SkillResult<OfficeSkillCatalog>>
  /** @param name Invocation name. @param workspace Selected workspace.
   * @param id Managed identity, omitted for external entries. @returns Instruction text.
   */
  detail(this: void, name: string, workspace?: WorkspaceId, id?: OfficeSkillId): Promise<SkillResult<string>>
  /** @param path Host bundle path. @returns New library identity. */
  import(this: void, path: string): Promise<SkillResult<OfficeSkillId>>
  /** @param id Library identity. @param revision Conflict token. @param path Replacement directory. @returns Installed version. */
  update(this: void, id: OfficeSkillId, revision: number, path: string): Promise<SkillResult<number>>
  /** @param id Library identity. @param revision Conflict token. @param enabled New visibility. @returns Commit acknowledgement. */
  toggle(this: void, id: OfficeSkillId, revision: number, enabled: boolean): Promise<SkillResult<void>>
  /** @param id Library identity. @param revision Conflict token. @returns Removal acknowledgement. */
  remove(this: void, id: OfficeSkillId, revision: number): Promise<SkillResult<void>>
}
/** Bind owner actions to the generated client.
 * @param ctx Browser plugin context.
 * @returns Localized, failure-contained callbacks.
 */
export function skillOperations(ctx: Context): SkillOperations {
  return {
    inspect: path => settle(() => ctx.remote.officeSkills.inspect(path)),
    history: id => settle(() => ctx.remote.officeSkills.history(id)),
    list: workspace => settle(() => ctx.remote.officeSkills.list(workspace)),
    detail: async (name, workspace, id) => {
      const result = await settle(() => ctx.remote.officeSkills.detail(name, workspace, id))
      if (!result.ok) return result
      return result.value === undefined ? { ok: false, error: 'unavailable' } : { ok: true, value: result.value }
    },
    import: path => settle(() => ctx.remote.officeSkills.import(path)),
    update: (id, revision, path) => settle(() => ctx.remote.officeSkills.update(id, revision, path)),
    toggle: (id, revision, enabled) => settle(() => ctx.remote.officeSkills.setEnabled(id, revision, enabled)),
    remove: (id, revision) => settle(() => ctx.remote.officeSkills.delete(id, revision)),
  }
}
async function settle<T>(operation: () => Promise<RemoteResult<T>>): Promise<SkillResult<T>> {
  try {
    const result = await operation()
    if (result.ok) return result
    switch (result.error.code) {
      case 'office-skills/invalid': return { ok: false, error: 'invalid' }
      case 'office-skills/conflict': return { ok: false, error: 'conflict' }
      case 'office-skills/unavailable': return { ok: false, error: 'unavailable' }
      case 'office-skills/duplicate': return { ok: false, error: 'duplicate' }
      default: return { ok: false, error: 'failed' }
    }
  } catch (_error) {
    // The connection may have ended after commit; a fresh list reports installed state.
    return { ok: false, error: 'failed' }
  }
}
