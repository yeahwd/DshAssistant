/** Durable instruction library over the existing skill catalog and plugin manager. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { access, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { SkillCandidate, SkillDefinition, SkillProviderControl } from '@deepseek-ai/dsh-skill'
import { SubprocessExecutableNotFoundError } from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-workspace'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { importSkill, invalid, type ImportLimits } from './import.ts'
import { officeSkillsDomain } from './spec.ts'
import { scanSkill } from './scan.ts'
import type { OfficeSkillCatalog, OfficeSkillId, OfficeSkillRecord, OfficeSkillRow, OfficeSkillVersion, SkillProblem, SkillInspection, SkillHistoryEntry } from './types.ts'

export type * from './types.ts'
export { officeSkillsDomain } from './spec.ts'

declare module '@deepseek-ai/cordis' { interface Context { officeSkills: OfficeSkills } }
/** Managed storage location and import limits. */
export interface Config extends ImportLimits {
  /** Private resource directory; defaults to the managed library below DSH home. */
  directory?: string
}

/** Owner-only management of instruction bundles; importing never installs executable plugins. */
export default class OfficeSkills extends TypertRemoteService {
  static Config: z<Config> = z.object({
    directory: z.string(), maxFiles: z.number().step(1).min(1).required(),
    maxBytes: z.number().step(1).min(1).required(), maxInstructionBytes: z.number().step(1).min(1).required(),
  })
  static inject = ['storageDomain', 'skills', 'subprocess', 'pluginManager', 'workspaceRegistry', 'agents']
  private domain!: Domain<typeof officeSkillsDomain>
  private control!: SkillProviderControl
  private tail: Promise<unknown> = Promise.resolve()
  private stopped = false
  private readonly root: string

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'officeSkills')
    this.root = config.directory === undefined ? dshHomePath('office-skills') : resolve(config.directory)
  }

  protected async* [Service.init]() {
    await mkdir(this.root, { recursive: true })
    this.domain = await this.ctx.storageDomain.open(officeSkillsDomain)
    let unregister: (() => void) | undefined = undefined
    yield async () => {
      this.stopped = true
      try { await this.tail; unregister?.() } finally { await this.domain.close() }
    }
    unregister = this.ctx.skills.registerProvider((control) => {
      this.control = control
      return {
        name: 'office-library',
        list: async () => {
          const candidates: SkillCandidate[] = []
          for (const [id, record] of this.table.entries()) {
            if (record.deleted || !record.enabled) continue
            const version = current(record)
            if ((await this.problems(version)).length === 0) candidates.push({ ...this.definition(version), rank: 350, locator: id })
          }
          return candidates
        },
        get: async (candidate) => {
          const record = [...this.table.entries()].find(([id]) => id === candidate.locator)?.[1]
          if (record === undefined || record.deleted || !record.enabled) return undefined
          const version = current(record)
          return (await this.problems(version)).length === 0 ? this.definition(version) : undefined
        },
      }
    })
    this.ctx.on('plugin-manager/changed', () => { this.control.invalidate() })
    this.ctx.on('agent/pre-step', (_event, next) => { this.control.invalidate(); return next() }, { prepend: true })
  }

  private get table() { return this.domain.table('skills') }

  /** Read managed versions and the selected workspace's existing catalog.
   * @param workspaceId Existing workspace, or user-level discovery when omitted.
   * @returns Availability and concrete missing prerequisites.
   */
  @Remote
  async list(workspaceId?: WorkspaceId): Promise<OfficeSkillCatalog> {
    this.control.invalidate()
    const cwd = this.cwd(workspaceId)
    const catalog = await this.ctx.skills.snapshot(cwd === undefined ? {} : { cwd })
    const rows: OfficeSkillRow[] = catalog.skills.filter(skill => skill.provider !== 'office-library').map(skill => ({ name: skill.name, description: skill.description, provider: skill.provider, enabled: true, available: true, problems: [] }))
    for (const [id, record] of this.table.entries()) {
      if (record.deleted) continue
      const version = current(record)
      const problems = await this.problems(version)
      const winner = catalog.skills.find(skill => skill.name === version.definition.name)
      if (winner !== undefined && winner.provider !== 'office-library') problems.push({ kind: 'shadowed', name: winner.provider })
      rows.push({ id, revision: record.revision, version: version.version,
        name: version.definition.name, description: version.definition.description,
        provider: 'office-library', enabled: record.enabled, available: record.enabled && problems.length === 0, problems })
    }
    return { rows: rows.sort((a, b) => a.name.localeCompare(b.name)), complete: catalog.complete }
  }

  /** Read instructions, including disabled managed entries.
   * @param name Skill invocation name.
   * @param workspaceId Workspace for read-only external skill discovery.
   * @param id Managed identity when viewing a library row; omission reads the winning external catalog entry.
   * @returns Saved or externally supplied instructions, if present.
   */
  @Remote
  async detail(name: string, workspaceId?: WorkspaceId, id?: OfficeSkillId): Promise<string | undefined> {
    if (id !== undefined) {
      const managed = this.table.get(id)
      if (managed === undefined || managed.deleted || current(managed).definition.name !== name) return undefined
      return current(managed).definition.content
    }
    const cwd = this.cwd(workspaceId)
    return (await this.ctx.skills.get(name, cwd === undefined ? {} : { cwd }))?.content
  }

  /** Inspect a bounded local copy without installing or executing it.
   * @param path Absolute Host directory or SKILL.md path.
   * @returns Static risk indicators and current missing prerequisites; no findings does not establish safety.
   */
  @Remote
  async inspect(path: string): Promise<SkillInspection> {
    return this.enqueue(async () => {
      const version = await importSkill(this.ctx, path, this.root, this.config, 1)
      try {
        return { name: version.definition.name, description: version.definition.description, requirements: version.requirements,
          problems: await this.problems(version), findings: await scanSkill(join(this.root, version.directory)) }
      } finally { await this.discard(version) }
    })
  }

  /** Read retained instructions without changing the selected version.
   * @param id Managed library identity.
   * @returns All installed versions in ascending order, including removed records.
   */
  @Remote
  history(id: OfficeSkillId): SkillHistoryEntry[] {
    const record = this.table.get(id)
    if (record === undefined) throw new RemoteError('office-skills/unavailable', 'Reload the skill library', { id })
    return record.versions.map(version => ({
      version: version.version, content: version.definition.content, requirements: version.requirements,
    }))
  }

  /** Import an explicit local bundle under its declared skill name.
   * @param path Absolute Host directory or SKILL.md path chosen by the owner.
   * @returns Durable library identity.
   */
  @Remote
  async import(path: string): Promise<OfficeSkillId> {
    return this.enqueue(async () => {
      const version = await importSkill(this.ctx, path, this.root, this.config, 1)
      const id = randomUUID() as OfficeSkillId
      try {
        const name = version.definition.name
        const installed = [...this.table.entries()].some(([, record]) => !record.deleted && current(record).definition.name === name)
        this.control.invalidate()
        if (installed || (await this.ctx.skills.list()).some(skill => skill.name === name)) throw new RemoteError('office-skills/duplicate', 'A skill already owns this name', { name })
        await this.table.put(id, { revision: 1, enabled: true, deleted: false, versions: [version] })
      } catch (error) { await this.discard(version); throw error }
      this.changed(id)
      return id
    })
  }

  /** Validate a replacement before changing the installed version.
   * @param id Library identity.
   * @param revision Conflict token.
   * @param path Absolute replacement bundle path; its invocation name must match.
   * @returns Newly installed version number; failures retain the previous version.
   */
  @Remote
  async update(id: OfficeSkillId, revision: number, path: string): Promise<number> {
    return this.enqueue(async () => {
      const record = this.require(id, revision)
      const version = await importSkill(this.ctx, path, this.root, this.config, current(record).version + 1)
      try {
        if (version.definition.name !== current(record).definition.name) throw invalid('different-name')
        await this.table.put(id, { ...record, revision: revision + 1, versions: [...record.versions, version] })
      } catch (error) { await this.discard(version); throw error }
      this.changed(id)
      return version.version
    })
  }

  /** Change future catalog visibility without deleting files.
   * @param id Library identity.
   * @param revision Conflict token.
   * @param enabled Whether invocation is allowed when prerequisites are ready.
   */
  @Remote
  async setEnabled(id: OfficeSkillId, revision: number, enabled: boolean): Promise<void> {
    return this.enqueue(async () => {
      const record = this.require(id, revision)
      await this.table.put(id, { ...record, revision: revision + 1, enabled })
      this.changed(id)
    })
  }

  /** Remove future availability while retaining historical resource versions.
   * @param id Library identity.
   * @param revision Conflict token.
   */
  @Remote
  async delete(id: OfficeSkillId, revision: number): Promise<void> {
    return this.enqueue(async () => {
      const record = this.require(id, revision)
      await this.table.put(id, { ...record, revision: revision + 1, deleted: true, enabled: false })
      this.changed(id)
    })
  }

  private require(id: OfficeSkillId, revision: number): OfficeSkillRecord {
    const record = this.table.get(id)
    if (record === undefined || record.deleted) throw new RemoteError('office-skills/unavailable', 'Reload the skill library', { id })
    if (record.revision !== revision) throw new RemoteError('office-skills/conflict', 'Reload before changing this skill', { id })
    return record
  }
  private definition(version: OfficeSkillVersion): SkillDefinition {
    const directory = join(this.root, version.directory)
    return { ...version.definition, path: join(directory, 'SKILL.md'), resourceBase: { kind: 'directory', path: directory } }
  }
  private async problems(version: OfficeSkillVersion): Promise<SkillProblem[]> {
    const problems: SkillProblem[] = []
    try { await access(join(this.root, version.directory, 'SKILL.md')) } catch (_error) { problems.push({ kind: 'files', name: version.definition.name }) }
    for (const command of version.requirements.commands) {
      try { await this.ctx.subprocess.resolveExecutable(command) } catch (error) {
        if (!(error instanceof SubprocessExecutableNotFoundError)) throw error
        problems.push({ kind: 'command', name: command })
      }
    }
    if (version.requirements.bundles.length > 0) {
      const bundles = await this.ctx.pluginManager.listBundles()
      const plugins = await this.ctx.pluginManager.listPlugins()
      for (const name of version.requirements.bundles) {
        const bundle = bundles.find(row => row.name === name)
        if (bundle === undefined || bundle.availability === 'missing' || !bundle.enabled || bundle.error !== undefined || bundle.rows.some(row => row.entryId === undefined || !plugins.some(plugin => plugin.entryId === row.entryId && plugin.enabled && plugin.fiberPhase === 'active'))) problems.push({ kind: 'bundle', name })
      }
    }
    return problems
  }
  private cwd(id?: WorkspaceId): string | undefined {
    if (id === undefined) return undefined
    const workspace = this.ctx.workspaceRegistry.get(id)
    if (workspace === undefined) throw invalid('workspace')
    return workspace.path
  }
  private changed(id: OfficeSkillId): void { this.control.invalidate(); this.ctx.emit('office-skills/changed', { id }) }
  private async discard(version: OfficeSkillVersion): Promise<void> {
    await rm(join(this.root, version.directory), { recursive: true, force: true })
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.stopped) return Promise.reject(new Error('Skill library is unloading'))
    const pending = this.tail.then(operation)
    this.tail = pending.catch((_error: unknown) => { /* The caller owns the operation failure; later writes remain admitted. */ })
    return pending
  }
}
function current(record: OfficeSkillRecord): OfficeSkillVersion {
  const version = record.versions.at(-1)
  assert(version !== undefined, 'Managed skill has no installed version')
  return version
}
