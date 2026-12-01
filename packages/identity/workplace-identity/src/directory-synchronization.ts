/** Owned directory reconciliation with durable partial results and nondestructive incremental runs. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Directory } from './access.ts'
import { AccessError } from './access.ts'
import type { GroupOffice } from './group.ts'
import { EnterpriseOffice } from './enterprise.ts'
import { indexDepartments } from './departments.ts'
import { IntegrationStore } from './integration-store.ts'
import { directorySource, type DirectorySource, type IntegrationId, type SynchronizationReceipt } from './integration-state.ts'
import {
  IntegrationError,
  IntegrationVault,
  integrationDigest,
  mappedField,
  type IntegrationLimits,
} from './integration-security.ts'
import { DirectoryReaders, directorySnapshot, type DirectorySnapshot } from './directory-source-providers.ts'

function requestId(value: unknown): string {
  const bytes = createHash('sha256').update(JSON.stringify(value)).digest().subarray(0, 16)
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x40, 6)
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8)
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
const sourceInput = directorySource
  .omit({
    org: true,
    updated: true,
    actor: true,
    actorGeneration: true,
    bindings: true,
    firstFull: true,
    cursor: true,
    nextFull: true,
    nextIncremental: true,
  })
  .extend({ revision: z.int().nonnegative(), secret: z.string().max(32768) })

/** Source credentials, scheduling and reconciliation belong to one installation writer. */
export class DirectorySynchronization {
  private readonly running = new Map<string, Promise<SynchronizationReceipt>>()
  private readonly abort = new AbortController()
  private timer: ReturnType<typeof setInterval> | undefined
  private schedule = Promise.resolve()
  /** A failed schedule stops automatic work until an administrator restarts the service. */
  scheduleUnavailable = false
  constructor(
    private readonly store: IntegrationStore,
    private readonly group: GroupOffice,
    private readonly vault: IntegrationVault,
    readonly readers: DirectoryReaders,
    private readonly limits: IntegrationLimits,
  ) {}
  private get directory(): Directory {
    return this.store.directory
  }

  /** Save a source and independent full/incremental schedules after an optimistic revision check.
   * @param token Company administrator login.
   * @param org Source company.
   * @param input Wire configuration; an empty secret preserves the existing credential.
   * @returns Saved source identifier and configuration revision.
   */
  async save(token: string, org: string, input: unknown): Promise<{ id: IntegrationId; revision: number }> {
    const parsed = sourceInput.safeParse(input)
    if (!parsed.success) throw new IntegrationError('invalid-configuration')
    const value = parsed.data
    this.readers.get(value.provider)
    return this.store.write((state) => {
      const actor = this.store.admin(token, org),
        prior = state.sources.find(s => s.id === value.id)
      if ((prior && (prior.org !== org || prior.revision !== value.revision)) || (!prior && value.revision !== 0))
        throw new IntegrationError('stale-configuration', 409)
      if (this.running.has(value.id)) throw new IntegrationError('sync-running', 409)
      if (!this.group.hierarchy(org).departments.some(d => d.id === value.rootDepartment))
        throw new IntegrationError('department-missing')
      if (
        prior &&
        (prior.provider !== value.provider ||
          prior.clientId !== value.clientId ||
          prior.endpoint !== value.endpoint ||
          prior.rootDepartment !== value.rootDepartment)
      )
        throw new IntegrationError('replace-source-required', 409)
      const secret = value.secret ? this.vault.seal(value.secret) : prior?.secret
      if (!secret) throw new IntegrationError('credential-required')
      const required = ['userId', 'name']
      const targets = value.mapping.map(m => m.target)
      if (!required.every(field => targets.includes(field as 'userId' | 'name')) || new Set(targets).size !== targets.length)
        throw new IntegrationError('invalid-mapping')
      const next: DirectorySource = {
        ...value,
        org,
        updated: new Date().toISOString(),
        revision: (prior?.revision ?? 0) + 1,
        secret,
        actor,
        actorGeneration: this.directory.enrolledMember(this.directory.self(token).org, actor).generation,
        bindings: prior?.bindings ?? [],
        firstFull: prior?.firstFull ?? false,
        ...(prior?.cursor ? { cursor: prior.cursor } : {}),
        ...(value.fullIntervalMinutes
          ? { nextFull: new Date(Date.now() + value.fullIntervalMinutes * 60000).toISOString() }
          : {}),
        ...(value.incrementalIntervalMinutes
          ? { nextIncremental: new Date(Date.now() + value.incrementalIntervalMinutes * 60000).toISOString() }
          : {}),
      }
      state.sources = [...state.sources.filter(s => s.id !== next.id), next]
      this.store.audit(state, org, actor, 'save-source', next.id)
      return { id: next.id, revision: next.revision }
    })
  }

  /** Remove source configuration while retaining its imported people and departments.
   * @param token Company administrator.
   * @param org Source company.
   * @param id Configuration identifier.
   * @param revision Reviewed configuration revision.
   */
  async remove(token: string, org: string, id: string, revision: number): Promise<void> {
    await this.store.write((state) => {
      const actor = this.store.admin(token, org),
        source = state.sources.find(s => s.id === id && s.org === org)
      if (!source || source.revision !== revision) throw new IntegrationError('stale-configuration', 409)
      if (this.running.has(id)) throw new IntegrationError('sync-running', 409)
      state.sources = state.sources.filter(s => s !== source)
      this.store.audit(state, org, actor, 'remove-source-retain-directory', id)
    })
  }

  /** Preview mapped attributes without creating or matching local employees.
   * @param token Administrator login.
   * @param org Company.
   * @param id Configured source.
   * @returns First source row and mapped values; credentials remain private.
   */
  async test(
    token: string,
    org: string,
    id: string,
  ): Promise<{ fields: Record<string, string>; members: number; departments: number }> {
    this.store.admin(token, org)
    const source = this.store.read().sources.find(s => s.org === org && s.id === id)
    if (!source) throw new IntegrationError('source-missing')
    const snapshot = await this.readers
      .get(source.provider)
      .read(source, this.vault.open(source.secret), 'full', this.abort.signal)
    this.store.admin(token, org)
    return {
      fields: Object.fromEntries(source.mapping.map(m => [m.target, mappedField(snapshot.members[0]?.attributes ?? {}, m)])),
      members: snapshot.members.length,
      departments: snapshot.departments.length,
    }
  }

  /** Run one source without overlapping another run or deleting during incremental reconciliation.
   * @param token Current administrator.
   * @param org Company.
   * @param id Source identifier.
   * @param mode Requested synchronization mode.
   * @param trigger Manual or scheduled invocation.
   * @returns Durable result with per-row failures, conflicts and deletion protection.
   */
  run(
    token: string,
    org: string,
    id: string,
    mode: 'full' | 'incremental',
    trigger: 'manual' | 'scheduled' = 'manual',
  ): Promise<SynchronizationReceipt> {
    this.store.admin(token, org)
    if (this.running.has(id)) throw new IntegrationError('sync-running', 409)
    const work = this.perform(token, org, id, mode, trigger)
    this.running.set(id, work)
    void work.finally(() => this.running.delete(id)).catch(() => undefined)
    return work
  }
  private fingerprint(kind: 'member' | 'department', org: string, local: string): string {
    if (kind === 'department') {
      const dept = this.group.hierarchy(org).departments.find(d => d.id === local)
      return integrationDigest(dept ? { name: dept.name, parentId: dept.parentId ?? '', leader: dept.leader ?? '' } : null)
    }
    const person = this.directory.enterprise().people.find(p => p.user === local),
      status = this.directory.subjects().find(m => m.user === local && m.org === org)?.status
    return integrationDigest({
      name: person?.name,
      details: person?.details && {
        username: person.details.username,
        phone: person.details.phone,
        email: person.details.email,
        employeeNumber: person.details.employeeNumber,
        position: person.details.position,
        joinedOn: person.details.joinedOn,
        userId: person.details.userId,
      },
      departments: this.group.departmentsOf(org, local).sort(),
      status,
    })
  }
  private async perform(
    token: string,
    org: string,
    id: string,
    mode: 'full' | 'incremental',
    trigger: 'manual' | 'scheduled',
  ): Promise<SynchronizationReceipt> {
    const source = this.store.read().sources.find(s => s.id === id && s.org === org)
    if (!source || !source.enabled) throw new IntegrationError('source-disabled', 409)
    if (mode === 'incremental' && !source.firstFull) throw new IntegrationError('first-full-required', 409)
    const run: SynchronizationReceipt = {
      id: randomUUID() as IntegrationId,
      source: source.id,
      org,
      mode,
      trigger,
      status: 'running',
      started: new Date().toISOString(),
      actor: this.store.admin(token, org),
      revision: source.revision,
      rows: [],
      reason: '',
    }
    await this.store.write((state) => {
      this.store.admin(token, org)
      state.runs.push(run)
    })
    const save = async () => {
      await this.store.write((state) => {
        const index = state.runs.findIndex(r => r.id === run.id)
        state.runs[index] = structuredClone(run)
      })
    }
    try {
      const data = directorySnapshot.parse(
        await this.readers.get(source.provider).read(source, this.vault.open(source.secret), mode, this.abort.signal),
      )
      if (data.members.length + data.departments.length > this.limits.maxRows || (!data.complete && mode === 'full'))
        throw new IntegrationError('incomplete-directory', 503)
      if (
        new Set(data.members.map(m => m.id)).size !== data.members.length ||
        new Set(data.departments.map(d => d.id)).size !== data.departments.length
      )
        throw new IntegrationError('duplicate-external-id', 503)
      const missing =
        mode === 'full'
          ? source.bindings.filter(
            b => !(b.kind === 'member' ? data.members : data.departments).some(row => row.id === b.external),
          )
          : []
      if (
        missing.filter(b => b.kind === 'member').length > source.deletionLimit ||
        missing.filter(b => b.kind === 'department').length > source.departmentDeletionLimit
      ) {
        run.status = 'protected'
        run.reason = 'deletion-protection'
        run.rows = missing.map(b => ({
          kind: b.kind,
          external: b.external,
          local: b.local,
          action: 'delete',
          status: 'conflict',
          reason: 'deletion-protection',
        }))
      } else {
        const ordered = this.departments(data)
        for (const dept of ordered)
          await this.row(
            token,
            source,
            run,
            'department',
            dept.id,
            async (binding) => {
              const parentId = dept.parent
                ? source.bindings.find(b => b.kind === 'department' && b.external === dept.parent)?.local
                : source.rootDepartment
              if (!parentId) throw new IntegrationError('parent-unavailable', 409)
              const cmd = binding
                ? { action: 'edit-department' as const, id: binding.local, name: dept.name, parentId, leader: '' }
                : { action: 'department' as const, name: dept.name, parentId }
              return (
                await this.group.change(token, org, this.group.hierarchy(org).revision, {
                  ...cmd,
                  requestId: requestId([source.id, 'department', dept.id, cmd]),
                })
              ).id
            },
            save,
          )
        const office = new EnterpriseOffice(this.directory, this.group)
        for (const member of data.members)
          await this.row(
            token,
            source,
            run,
            'member',
            member.id,
            async (binding) => {
              const departments = member.departments.map(
                external => source.bindings.find(b => b.kind === 'department' && b.external === external)?.local,
              )
              if (departments.some(d => !d)) throw new IntegrationError('parent-unavailable', 409)
              const form = new URLSearchParams({
                name: '',
                username: '',
                userId: '',
                phone: '',
                email: '',
                position: '',
                employeeNumber: '',
                joinedOn: '',
                department: departments[0] ?? source.rootDepartment,
                otherDepartments: departments.slice(1).join(','),
                seat: 'keep',
              })
              for (const mapping of source.mapping) {
                const value = mappedField(member.attributes, mapping)
                if (value || !binding || ['name', 'userId'].includes(mapping.target)) form.set(mapping.target, value)
                else
                  form.set(
                    mapping.target,
                    this.directory.enterprise().people.find(p => p.user === binding.local)?.details?.[
                      mapping.target as 'email' | 'phone'
                    ] ?? '',
                  )
              }
              form.set('requestId', requestId([source.id, 'member', member.id, [...form]]))
              return (await office.synchronizeMember(token, org, form, binding?.local)).user
            },
            save,
          )
        const departmentIndex = indexDepartments(this.group.hierarchy(org).departments)
        for (const binding of [...missing].sort((a, b) =>
          a.kind === b.kind ? (departmentIndex.byId.get(b.local)?.depth ?? 0) -
            (departmentIndex.byId.get(a.local)?.depth ?? 0) : a.kind === 'member' ? -1 : 1,
        )) {
          const row: SynchronizationReceipt['rows'][number] = { ...binding, action: 'delete', status: 'pending', reason: '' }
          run.rows.push(row)
          await save()
          try {
            this.current(token, source)
            if (binding.fingerprint !== this.fingerprint(binding.kind, org, binding.local))
              throw new IntegrationError('locally-modified', 409)
            if (binding.kind === 'member') await this.directory.change(token, org, binding.local, 'revoke', binding.local)
            else
              await this.group.change(token, org, this.group.hierarchy(org).revision, {
                action: 'delete-department',
                id: binding.local,
                requestId: requestId([source.id, 'delete', binding.local]),
              })
            source.bindings = source.bindings.filter(b => b !== binding)
            await this.persistBindings(source)
            row.status = 'success'
          } catch (error) {
            row.status = 'conflict'
            row.reason =
              error instanceof IntegrationError
                ? error.reason
                : error instanceof AccessError
                  ? 'directory-protected'
                  : 'write-unavailable'
          }
          await save()
        }
        run.status = run.rows.some(r => r.status !== 'success') ? 'partial' : 'success'
        await this.store.write((state) => {
          const current = state.sources.find(s => s.id === source.id)
          if (!current || current.revision !== source.revision) throw new IntegrationError('stale-configuration', 409)
          if (run.status === 'success') {
            current.firstFull ||= mode === 'full'
            current.cursor = data.cursor
          }
        })
      }
    } catch (error) {
      run.status = run.rows.some(r => r.status === 'success') ? 'partial' : 'failed'
      run.reason =
        error instanceof IntegrationError
          ? error.reason
          : error instanceof AccessError
            ? 'permission-changed'
            : 'upstream-or-storage-unavailable'
    }
    run.finished = new Date().toISOString()
    await save()
    return structuredClone(run)
  }
  private current(token: string, source: DirectorySource): void {
    this.abort.signal.throwIfAborted()
    this.store.admin(token, source.org)
    if (!this.store.read().sources.some(s => s.id === source.id && s.enabled && s.revision === source.revision))
      throw new IntegrationError('stale-configuration', 409)
  }
  private async row(
    token: string,
    source: DirectorySource,
    run: SynchronizationReceipt,
    kind: 'member' | 'department',
    external: string,
    apply: (binding: DirectorySource['bindings'][number] | undefined) => Promise<string>,
    save: () => Promise<void>,
  ): Promise<void> {
    const binding = source.bindings.find(b => b.kind === kind && b.external === external)
    const row: SynchronizationReceipt['rows'][number] = {
      kind,
      external,
      local: binding?.local ?? '',
      action: binding ? 'update' : 'create',
      status: 'pending',
      reason: '',
    }
    run.rows.push(row)
    await save()
    try {
      this.current(token, source)
      if (binding && binding.fingerprint !== this.fingerprint(kind, source.org, binding.local))
        throw new IntegrationError('locally-modified', 409)
      const local = await apply(binding)
      const next = { kind, external, local, fingerprint: this.fingerprint(kind, source.org, local) }
      source.bindings = [...source.bindings.filter(b => b !== binding), next]
      await this.persistBindings(source)
      row.local = local
      row.status = 'success'
    } catch (error) {
      row.status = error instanceof AccessError && error.status === 409 ? 'conflict' : 'failed'
      row.reason =
        error instanceof IntegrationError
          ? error.reason
          : error instanceof AccessError
            ? 'directory-rejected'
            : 'write-unavailable'
    }
    await save()
  }
  private async persistBindings(source: DirectorySource): Promise<void> {
    await this.store.write((state) => {
      const current = state.sources.find(s => s.id === source.id)
      if (!current || current.revision !== source.revision) throw new IntegrationError('stale-configuration', 409)
      current.bindings = structuredClone(source.bindings)
    })
  }
  private departments(data: DirectorySnapshot): DirectorySnapshot['departments'] {
    const remaining = [...data.departments],
      result: DirectorySnapshot['departments'] = [],
      done = new Set<string>()
    while (remaining.length) {
      const index = remaining.findIndex(d => !d.parent || done.has(d.parent))
      if (index < 0) throw new IntegrationError('directory-cycle-or-parent-missing', 503)
      const next = remaining.splice(index, 1)[0]
      if (!next) throw new IntegrationError('directory-cycle-or-parent-missing', 503)
      result.push(next)
      done.add(next.id)
    }
    return result
  }
  /** Recover interrupted receipts and start the deployment-owned schedule timer. */
  async start(): Promise<void> {
    await this.store.write((state) => {
      for (const run of state.runs)
        if (run.status === 'running') {
          run.status = 'interrupted'
          run.reason = 'restart-retry-required'
          run.finished = new Date().toISOString()
        }
    })
    this.timer = setInterval(() => {
      this.schedule = this.schedule
        .then(() => this.tick())
        .catch((_error: unknown) => {
          this.scheduleUnavailable = true
          if (this.timer) clearInterval(this.timer)
          process.stderr.write(
            'Workplace directory schedules stopped: receipt storage is unavailable. Check storage and restart the service.\n',
          )
        })
    }, this.limits.scheduleTickMs).unref()
  }
  private async tick(): Promise<void> {
    if (this.abort.signal.aborted) return
    for (const source of this.store.read().sources.filter(s => s.enabled)) {
      const full = !!source.nextFull && Date.parse(source.nextFull) <= Date.now(),
        incremental = !!source.nextIncremental && Date.parse(source.nextIncremental) <= Date.now()
      if ((!full && !incremental) || this.running.has(source.id)) continue
      await this.store.write((state) => {
        const current = state.sources.find(s => s.id === source.id)
        if (!current) return
        if (full) current.nextFull = new Date(Date.now() + source.fullIntervalMinutes * 60000).toISOString()
        if (incremental) current.nextIncremental = new Date(Date.now() + source.incrementalIntervalMinutes * 60000).toISOString()
      })
      let token: string | undefined
      try {
        token = this.store.authority(source.org, source.actor, source.actorGeneration)
        await this.run(token, source.org, source.id, full || !source.firstFull ? 'full' : 'incremental', 'scheduled')
      } catch (error) {
        await this.store.write((state) => {
          state.runs.push({
            id: randomUUID() as IntegrationId,
            source: source.id,
            org: source.org,
            mode: full ? 'full' : 'incremental',
            trigger: 'scheduled',
            status: 'failed',
            started: new Date().toISOString(),
            finished: new Date().toISOString(),
            actor: source.actor,
            revision: source.revision,
            rows: [],
            reason: error instanceof AccessError ? 'permission-changed' : 'schedule-unavailable',
          })
        })
      } finally {
        if (token) this.directory.logout(token)
      }
    }
  }
  /** Cancel readers and drain scheduled and manual work before closing storage. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.abort.abort()
    await this.schedule
    await Promise.allSettled(this.running.values())
  }
}
