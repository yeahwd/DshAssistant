/** Durable office experts, preset publication and execution admission. */
import type {} from '@deepseek-ai/dsh-schedule'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeOf, type ScopeKey } from '@deepseek-ai/dsh-scope'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-workspace'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type { ConnectorId } from '@deepseek-ai/dsh-connector'
import { restrictServerInstructions } from '@deepseek-ai/dsh-mcp-client'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { expertPreset, expertPresetId } from './preset.ts'
import { officeExpertsDomain } from './spec.ts'
import type { ExpertCatalog, ExpertDependency, ExpertDraft, ExpertId, ExpertRecord, ExpertSummary, ExpertVersion } from './types.ts'

export type * from './types.ts'
export { officeExpertsDomain, expertRecordSchema } from './spec.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    officeExperts: OfficeExperts
  }
}

/** Deployment settings for expert workspace instructions. */
export interface Config {
  /** Maximum UTF-8 bytes per workspace instruction chain. */
  instructionMaxBytes: number
}

/** Versioned expert definitions; persisted revisions remain available after disablement or deletion. */
export default class OfficeExperts extends TypertRemoteService {
  static Config: z<Config> = z.object({ instructionMaxBytes: z.number().step(1).min(1).required() })
  static inject = ['storageDomain', 'agentPresets', 'agents', 'skills', 'tools', 'workspaceRegistry', 'mcpManager', 'connectors', 'systemPrompt', 'workingDirectory']
  private domain!: Domain<typeof officeExpertsDomain>
  private readonly published = new Map<string, { id: ExpertId; version: ExpertVersion }>()
  private readonly publications: (() => Promise<void>)[] = []
  private tail: Promise<unknown> = Promise.resolve()
  private stopped = false

  constructor(ctx: Context, private readonly config: Config) { super(ctx, 'officeExperts') }

  protected async* [Service.init]() {
    this.domain = await this.ctx.storageDomain.open(officeExpertsDomain)
    yield async () => {
      this.stopped = true
      try {
        await this.tail
        await Promise.all(this.publications.reverse().map(dispose => dispose()))
      } finally { await this.domain.close() }
    }
    for (const [id, record] of this.table.entries()) {
      for (const version of record.versions) await this.publish(id, version)
    }
    yield this.ctx.on('schedule/presets', async next => [
      ...await next(),
      ...this.list().filter(expert => expert.enabled).map(expert => ({
        id: expertPresetId(expert.id, expert.current.version), name: `${expert.current.name} · v${expert.current.version}`,
      })),
    ])
    this.ctx.on('agent/created', async ({ agent, source, signal }) => {
      const presetId = this.ctx.agentPresets.composedPreset(agent.ctx)
      const saved = presetId === undefined ? undefined : this.published.get(presetId)
      if (saved === undefined) return
      if (source === 'startup') this.assertStart(saved.id, saved.version.version)
      const missing = await this.dependencies(saved.version, this.ctx.workingDirectory.get(agent.session), scopeOf(agent.ctx), signal)
      this.assertDependencies(missing)
      this.installPolicy(agent, saved.version)
    })
  }

  private get table() { return this.domain.table('experts') }

  /** Read visible experts; deletion tombstones remain private.
   * @returns Current saved versions and conflict tokens.
   */
  @Remote
  list(): ExpertSummary[] {
    return [...this.table.entries()].filter(([, record]) => !record.deleted).map(([id, record]) => this.summary(id, record))
  }

  /** Discover installed capabilities in an existing workspace.
   * @param workspaceId Existing workspace identity; omission discovers user-level skills.
   * @returns Skill names, completeness and configured connector readiness.
   */
  @Remote
  async catalog(workspaceId?: WorkspaceId): Promise<ExpertCatalog> {
    const cwd = this.cwd(workspaceId)
    const skills = await this.ctx.skills.snapshot(cwd === undefined ? {} : { cwd })
    return {
      skills: skills.skills.map(skill => skill.name), complete: skills.complete,
      connectors: [...this.ctx.mcpManager.list().filter(server => server.configured).map(server => ({ name: server.name, connected: server.status.state === 'connected' })),
        ...(await this.ctx.connectors.list()).map(row => ({ name: `connector:${row.id}`, connected: row.status === 'ready' }))],
    }
  }

  /** Save a new expert with its first immutable version.
   * @param draft User-authored configuration.
   * @returns The durably saved expert; a broken composition is reported at preparation.
   */
  @Remote
  async create(draft: ExpertDraft): Promise<ExpertSummary> {
    validateDraft(draft)
    return this.enqueue(async () => {
      const id = randomUUID() as ExpertId
      const version = { ...draft, version: 1 }
      const record: ExpertRecord = { revision: 1, enabled: true, deleted: false, versions: [version] }
      await this.table.put(id, record)
      await this.publish(id, version)
      return this.summary(id, record)
    })
  }

  /** Append a version without altering configurations already bound to Sessions.
   * @param id Expert identity.
   * @param revision Conflict token read by the editor.
   * @param draft Replacement configuration.
   * @returns New version and updated conflict token.
   */
  @Remote
  async save(id: ExpertId, revision: number, draft: ExpertDraft): Promise<ExpertSummary> {
    validateDraft(draft)
    return this.enqueue(async () => {
      this.require(id)
      const record = await this.table.update(id, (previous) => {
        assertRevision(id, previous, revision)
        return { ...previous, revision: previous.revision + 1,
          versions: [...previous.versions, { ...draft, version: previous.versions.length + 1 }],
        }
      })
      await this.publish(id, current(record))
      return this.summary(id, record)
    })
  }

  /** Enable or disable future launches; existing Sessions retain their configuration.
   * @param id Expert identity.
   * @param revision Conflict token.
   * @param enabled Whether new tasks may start.
   * @returns Updated editor row.
   */
  @Remote
  async setEnabled(id: ExpertId, revision: number, enabled: boolean): Promise<ExpertSummary> {
    return this.enqueue(async () => {
      this.require(id)
      const record = await this.table.update(id, (previous) => {
        assertRevision(id, previous, revision)
        return { ...previous, revision: previous.revision + 1, enabled }
      })
      return this.summary(id, record)
    })
  }

  /** Hide an expert while retaining all revisions needed by historical Sessions.
   * @param id Expert identity.
   * @param revision Conflict token.
   * @returns Once the deletion tombstone is durable.
   */
  @Remote('delete')
  async remove(id: ExpertId, revision: number): Promise<void> {
    await this.enqueue(async () => {
      this.require(id)
      await this.table.update(id, (previous) => {
        assertRevision(id, previous, revision)
        return { ...previous, revision: previous.revision + 1, deleted: true, enabled: false }
      })
    })
  }

  /** Check dependencies before the normal Session controller creates an expert task.
   * @param id Expert identity.
   * @param revision Conflict token of the selected editor row.
   * @param workspaceId Existing workspace in which the task will run.
   * @returns The immutable preset identity for Session creation.
   */
  @Remote
  async prepare(id: ExpertId, revision: number, workspaceId?: WorkspaceId): Promise<string> {
    const record = this.require(id)
    assertRevision(id, record, revision)
    const version = current(record)
    this.assertStart(id, version.version)
    const missing = await this.dependencies(version, this.cwd(workspaceId))
    const preset = await this.ctx.agentPresets.resolve(expertPresetId(id, version.version))
    if (preset.broken !== undefined) missing.push({ kind: 'preset', name: version.name })
    this.assertDependencies(missing)
    return preset.id
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.stopped) return Promise.reject(new Error('Office expert service is stopping'))
    const pending = this.tail.then(operation)
    this.tail = pending.catch(() => undefined)
    return pending
  }

  private require(id: ExpertId): ExpertRecord {
    const record = this.table.get(id)
    if (record === undefined || record.deleted) throw unavailable(id)
    return record
  }

  private assertStart(id: ExpertId, version: number): void {
    const record = this.require(id)
    if (!record.enabled || current(record).version !== version) throw unavailable(id)
  }

  private cwd(workspaceId?: WorkspaceId): string | undefined {
    if (workspaceId === undefined) return undefined
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) throw new RemoteError('workspace/not-found', 'Workspace not found', { workspaceId })
    return workspace.path
  }

  private summary(id: ExpertId, record: ExpertRecord): ExpertSummary {
    return { id, revision: record.revision, enabled: record.enabled, current: current(record) }
  }

  private async publish(id: ExpertId, version: ExpertVersion): Promise<void> {
    const definition = expertPreset(id, version, this.config.instructionMaxBytes)
    this.publications.push(await this.ctx.agentPresets.register(definition))
    this.published.set(definition.id, { id, version })
  }

  private async dependencies(version: ExpertVersion, cwd?: string, scope?: ScopeKey, signal?: AbortSignal): Promise<ExpertDependency[]> {
    const missing: ExpertDependency[] = []
    if (version.skills.length > 0) {
      const options = {
        ...cwd === undefined ? {} : { cwd }, ...scope === undefined ? {} : { scope }, ...signal === undefined ? {} : { signal },
      }
      const catalog = await this.ctx.skills.snapshot(options)
      if (!catalog.complete) missing.push({ kind: 'catalog', name: '' })
      for (const name of version.skills) {
        if (await this.ctx.skills.get(name, options) === undefined) missing.push({ kind: 'skill', name })
      }
    }
    const servers = this.ctx.mcpManager.list()
    const managed = await this.ctx.connectors.list()
    for (const name of version.connectors) {
      const ready = name.startsWith('connector:') ? managed.some(row => `connector:${row.id}` === name && row.status === 'ready')
        : servers.some(server => server.name === name && server.configured && server.status.state === 'connected')
      if (!ready) missing.push({ kind: 'connector', name })
    }
    return missing
  }

  private assertDependencies(missing: readonly ExpertDependency[]): void {
    if (missing.length > 0) throw new RemoteError('office-experts/dependencies', 'Restore the required skills and connections before starting this expert', { missing })
  }

  private installPolicy(agent: Agent, version: ExpertVersion): void {
    const ctx = agent.ctx
    const skills = ctx.get('skills')
    const tools = ctx.get('tools')
    const prompt = ctx.get('systemPrompt')
    assert(skills !== undefined && tools !== undefined && prompt !== undefined, 'Expert policy services are unavailable')
    skills.restrict(version.skills)
    restrictServerInstructions(ctx, version.connectors.filter(name => !name.startsWith('connector:')))
    prompt.section({ name: 'mcp-resource-servers', order: prompt.getSectionOrder('MCP_SERVERS'), text: '' })
    const globals = new Map(this.ctx.tools.definitions().map(tool => [tool.name, tool]))
    const localNames = this.ctx.tools.definitions(scopeOf(ctx)).filter(tool => globals.get(tool.name) !== tool).map(tool => tool.name)
    let allowed = new Set<string>()
    let signature: string | undefined
    let release: (() => void) | undefined
    const refresh = (): void => {
      const names = [...new Set([...localNames, ...version.connectors.flatMap(name => name.startsWith('connector:') ? this.ctx.connectors.toolNames(name.slice(10) as ConnectorId) : this.ctx.mcpManager.toolNames(name))])].sort()
      const next = JSON.stringify(names)
      if (signature === next) return
      signature = next
      allowed = new Set(names)
      release?.()
      release = tools.restrict({ allow: names })
    }
    refresh()
    tools.guard(exec => allowed.has(exec.name) ? undefined : 'This expert does not allow this capability')
    ctx.on('tools/change', refresh)
    ctx.on('mcp-manager/status', refresh)
    ctx.on('connectors/changed', refresh)
    ctx.on('agent/pre-step', async ({ signal }, next) => {
      this.assertDependencies(await this.dependencies(version, this.ctx.workingDirectory.get(agent.session), scopeOf(ctx), signal))
      return next()
    })
  }
}

function current(record: ExpertRecord): ExpertVersion {
  const version = record.versions.at(-1)
  assert(version !== undefined, 'Expert record has no saved version')
  return version
}

function unavailable(id: ExpertId) { return new RemoteError('office-experts/unavailable', 'This expert is unavailable for new tasks', { id }) }

function assertRevision(id: ExpertId, record: ExpertRecord, revision: number): void {
  if (record.deleted) throw unavailable(id)
  if (record.revision !== revision) throw new RemoteError('office-experts/conflict', 'Reload the expert before saving changes', { id })
}

function validateDraft(draft: ExpertDraft): void {
  for (const field of ['name', 'instructions'] as const) {
    if (draft[field].trim() === '') throw new RemoteError('office-experts/invalid', 'Enter a name and role instructions', { field })
  }
  for (const field of ['skills', 'connectors'] as const) {
    if (draft[field].some(name => name.trim() === '') || new Set(draft[field]).size !== draft[field].length) {
      throw new RemoteError('office-experts/invalid', 'Capability references must be unique and nonempty', { field })
    }
  }
}
