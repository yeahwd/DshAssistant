/** Company custody changes and durable connector withdrawal receipts for employee departures. */
import { randomUUID } from 'node:crypto'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import type { CompanyAsset, Departure, EnterpriseState } from './enterprise-state.ts'

type Job = Departure['jobs'][number]
type Attempt = Job['attempts'][number]
interface GrantProvider {
  clear(connector: string, account: string, pin: string): Promise<boolean>
  pin(connector: string, account: string): Promise<string | undefined>
  revoke(
    connector: string,
    account: string,
    fingerprint: string,
    exclusive: () => boolean,
    confirmed: (references: string[]) => Promise<void>,
  ): Promise<void>
}
type PublicJob = Omit<Job, 'fingerprint' | 'account'>
type Receipt = Omit<Departure, 'jobs' | 'review'> & { jobs: PublicJob[] }

/** Identity owns the local commit. Connector providers confirm only their own remote operations. */
export class Departures {
  private readonly running = new Map<string, Promise<void>>()
  private stopped = false
  constructor(
    private readonly directory: Directory,
    private readonly group: Pick<GroupOffice, 'mapping' | 'resources' | 'releaseOwners'>,
    private readonly provider: () => GrantProvider | undefined,
    private readonly report: (message: string) => void,
  ) {}

  /** Find transferable documents and current assistant releases assigned to an employee.
   * @param org Resource company.
   * @param user Employee whose assets are being reviewed.
   * @returns Current resources with their original identifiers and current custody.
   */
  assets(org: string, user: string): CompanyAsset[] {
    const { generation } = this.directory.enrolledMember(org, user)
    const stored = this.directory.enterprise().assets ?? []
    const docs = stored.filter(
      a => a.org === org && a.kind === 'document' && a.custodian === user && a.generation === generation,
    )
    const releases = this.group.releaseOwners(org).flatMap((r) => {
      const custody = stored.find(a => a.org === org && a.kind === 'assistant' && a.id === r.id)
      if (custody) return custody.custodian === user && custody.generation === generation ? [custody] : []
      if (r.requestedBy !== user) return []
      return [
        {
          kind: 'assistant' as const,
          org,
          id: r.id,
          name: r.title,
          origin: user,
          originGeneration: generation,
          custodian: user,
          generation,
        },
      ]
    })
    return [...docs, ...releases].sort((a, b) => a.id.localeCompare(b.id))
  }

  /** Put a personally owned collaboration document into company custody.
   * @param token Current document owner.
   * @param id Existing shared document.
   */
  async registerDocument(token: string, id: string): Promise<void> {
    await this.directory.serialize(async () => {
      const actor = this.directory.self(token),
        ledger = this.directory.enterprise()
      const doc = this.group
        .resources()
        .library?.list(actor)
        .find(d => d.owner === actor.user && d.id === id && d.role === 'owner')
      if (!doc) throw new AccessError(403)
      if (this.directory.custody(actor.org, 'document', actor.user, id)) return
      const { generation } = this.directory.enrolledMember(actor.org, actor.user)
      ;(ledger.assets ??= []).push({
        org: actor.org,
        kind: 'document',
        id,
        name: doc.name,
        origin: actor.user,
        originGeneration: generation,
        custodian: actor.user,
        generation,
      })
      ledger.revision++
      ledger.changes.push({
        org: actor.org,
        id: randomUUID(),
        actor: actor.user,
        target: id,
        action: 'company-document',
        reason: 'company-document',
        revision: ledger.revision,
        time: new Date().toISOString(),
      })
      await this.directory.saveEnterprise(ledger)
    })
  }

  /** Select distinct connector accounts for the original enrollment.
   * @param org Company.
   * @param user Departing employee.
   * @param generation Enrollment generation.
   * @returns Deduplicated external bindings.
   */
  bindings(org: string, user: string, generation: number): { connector: string; account: string }[] {
    const rows =
      this.group.mapping?.connectorBindings?.filter(
        b => b.org === org && b.user === user && b.generation === generation,
      ) ?? []
    return Array.from(
      new Map(
        rows.map(({ connector, account }) => [JSON.stringify([connector, account]), { connector, account }]),
      ).values(),
    )
  }
  private shared(org: string, user: string, job: { connector: string; account: string }): boolean {
    return !!this.group.mapping?.connectorBindings?.some((b) => {
      if ((b.org === org && b.user === user) || b.connector !== job.connector || b.account !== job.account) return false
      try {
        return this.directory.enrolledMember(b.org, b.user).generation === b.generation
      } catch (error) {
        if (error instanceof AccessError && error.status === 403) return false
        throw error
      }
    })
  }
  /** Capture local grant fingerprints before committing a departure. Missing credentials cannot be revoked by guesswork.
   * @param org Company.
   * @param user Employee.
   * @returns Pinned withdrawal tasks for this enrollment.
   */
  async prepare(org: string, user: string): Promise<Job[]> {
    const { generation } = this.directory.enrolledMember(org, user)
    return Promise.all(
      this.bindings(org, user, generation).map(async (binding) => {
        let fingerprint: string | undefined
        try {
          fingerprint = await this.provider()?.pin(binding.connector, binding.account)
        } catch (_error) {
          /* An unverified grant remains an explicit reconciliation item. */
        }
        return {
          id: randomUUID(),
          ...binding,
          ...(fingerprint ? { fingerprint } : {}),
          status: 'pending' as const,
          attempts: [],
        }
      }),
    )
  }
  /** Transfer custody and enqueue revocation in the same durable write as local account suspension.
   * @param ledger Identity state being committed.
   * @param record Departure context and captured resources.
   */
  commit(ledger: EnterpriseState, record: Departure): void {
    const { org, user, successor } = record
    if (record.assets.length) {
      if (!successor || successor === user) throw new AccessError(400)
      const next = this.directory.enrolledMember(org, successor)
      for (const asset of record.assets) {
        const all = (ledger.assets ??= [])
        const previous = all.findIndex(a => a.org === org && a.kind === asset.kind && a.id === asset.id)
        const replacement = { ...asset, custodian: successor, generation: next.generation }
        if (previous < 0) all.push(replacement)
        else all[previous] = replacement
      }
    }
    for (const job of record.jobs) {
      if (this.shared(org, user, job)) job.status = 'shared'
      else if (!job.fingerprint) job.status = 'unverified'
    }
    ;(ledger.departures ??= []).push(record)
  }
  /** Read redacted departure receipts within current audit authority.
   * @param token Auditor or administrator.
   * @param org Company.
   * @returns Handover and withdrawal receipts without credentials or provider account identifiers.
   */
  receipts(token: string, org: string): Receipt[] {
    this.directory.auditRecords(token, org)
    return (this.directory.enterprise().departures ?? [])
      .filter(r => r.org === org)
      .map(({ review: _review, jobs, ...r }) => ({
        ...r,
        jobs: jobs.map(({ account: _account, fingerprint: _fingerprint, ...row }) => row),
      }))
  }
  private mutate<T>(id: string, jobId: string, fn: (record: Departure, job: Job) => T): Promise<T> {
    return this.directory.serialize(async () => {
      const ledger = this.directory.enterprise(),
        record = ledger.departures?.find(r => r.id === id),
        job = record?.jobs.find(j => j.id === jobId)
      if (!record || !job) throw new AccessError(403)
      const value = fn(record, job)
      await this.directory.saveEnterprise(ledger)
      return value
    })
  }
  private open(org: string): boolean {
    return (
      !this.stopped &&
      (!this.group.mapping?.migration || this.group.resources().migration?.compareStage(org) === 'company')
    )
  }
  private exclusive(record: Departure, job: Job): boolean {
    return (
      this.open(record.org) &&
      this.directory.departedEnrollment(record.org, record.user, record.generation) &&
      this.bindings(record.org, record.user, record.generation).some(
        b => b.connector === job.connector && b.account === job.account,
      ) &&
      !this.shared(record.org, record.user, job)
    )
  }
  private async send(id: string, jobId: string): Promise<void> {
    const record = this.directory.enterprise().departures?.find(r => r.id === id),
      job = record?.jobs.find(j => j.id === jobId)
    if (job?.status === 'confirmed' && job.cleanup === 'pending' && job.fingerprint) {
      const service = this.provider()
      try {
        if (!service) throw new AccessError(503)
        const removed = await service.clear(job.connector, job.account, job.fingerprint)
        await this.mutate(id, jobId, (_r, j) => {
          j.cleanup = removed ? 'removed' : 'absent-or-replaced'
        })
      } catch (_error) {
        await this.mutate(id, jobId, (_r, j) => {
          j.cleanup = 'failed'
        })
      }
      return
    }
    const claimed = await this.mutate(id, jobId, (r, j) => {
      if (j.status !== 'pending' || !this.open(r.org)) return
      if (this.shared(r.org, r.user, j)) {
        j.status = 'shared'
        return
      }
      if (!j.fingerprint || !this.exclusive(r, j)) {
        j.status = 'unverified'
        return
      }
      const attempt: Attempt = {
        id: randomUUID(),
        by: j.assignedTo ?? r.by,
        started: new Date().toISOString(),
        status: 'sending',
      }
      j.status = 'sending'
      j.attempts.push(attempt)
      return { record: r, job: j, attempt: attempt.id, fingerprint: j.fingerprint }
    })
    if (!claimed) return
    const finish = (status: Attempt['status'], reason?: string, references?: string[]) =>
      this.mutate(id, jobId, (_r, j) => {
        const a = j.attempts.at(-1)
        if (!a || a.id !== claimed.attempt || j.status !== 'sending') return
        a.status = status
        a.ended = new Date().toISOString()
        if (reason) a.reason = reason
        if (status === 'confirmed') {
          j.cleanup = 'pending'
          a.references = references ?? []
        }
        j.status = status
      })
    try {
      const service = this.provider()
      if (!service) {
        await finish('failed', 'unavailable')
        return
      }
      await service.revoke(
        claimed.job.connector,
        claimed.job.account,
        claimed.fingerprint,
        () => this.exclusive(claimed.record, claimed.job),
        refs => finish('confirmed', undefined, refs),
      )
      await this.send(id, jobId)
    } catch (error) {
      const kind =
        error &&
        typeof error === 'object' &&
        'details' in error &&
        error.details &&
        typeof error.details === 'object' &&
        'kind' in error.details
          ? error.details.kind
          : undefined
      const reason =
        typeof kind === 'string' &&
        ['scope', 'network', 'rate-limited', 'expired', 'unavailable', 'invalid', 'unknown', 'cancelled'].includes(kind)
          ? kind
          : 'unknown'
      await finish(
        reason === 'scope'
          ? 'unverified'
          : reason === 'unknown' || reason === 'network' || reason === 'cancelled'
            ? 'unknown'
            : 'failed',
        reason,
      )
    }
  }
  /** Schedule pending durable work without duplicating an active provider call. */
  dispatch(): void {
    if (this.stopped) return
    for (const record of this.directory.enterprise().departures ?? []) {
      if (!this.open(record.org)) continue
      for (const job of record.jobs) {
        if (
          (job.status !== 'pending' && !(job.status === 'confirmed' && job.cleanup === 'pending')) ||
          this.running.has(job.id)
        )
          continue
        const task = this.send(record.id, job.id)
          .catch(() => this.report('Could not persist a departure receipt'))
          .finally(() => this.running.delete(job.id))
        this.running.set(job.id, task)
      }
    }
  }
  /** Mark interrupted deliveries uncertain before the new writer accepts retries. */
  async recover(): Promise<void> {
    for (const r of this.directory.enterprise().departures ?? [])
      for (const j of r.jobs)
        if (j.status === 'sending') {
          await this.mutate(r.id, j.id, (_r, job) => {
            const a = job.attempts.at(-1)
            if (a) {
              a.status = 'unknown'
              a.reason = 'interrupted'
              a.ended = new Date().toISOString()
            }
            job.status = 'unknown'
          })
        }
  }
  /** Retry a reviewed attempt under current company authority.
   * @param token Company administrator.
   * @param org Company.
   * @param id Departure receipt.
   * @param jobId Withdrawal receipt.
   * @param attempt Last observed attempt ID.
   */
  async retry(token: string, org: string, id: string, jobId: string, attempt: string): Promise<void> {
    await this.mutate(id, jobId, (r, j) => {
      if (r.org !== org || !this.directory.managesCompany(token, org)) throw new AccessError(403)
      if (!this.open(org) || j.attempts.at(-1)?.id !== attempt) throw new AccessError(409)
      if (j.status === 'confirmed' && j.cleanup === 'failed') j.cleanup = 'pending'
      else if (['failed', 'unknown'].includes(j.status)) j.status = 'pending'
      else throw new AccessError(409)
      r.responsible = this.directory.self(token).user
      j.assignedTo = r.responsible
    })
    const active = this.running.get(jobId)
    if (active) await active
    this.dispatch()
  }
  /** Drain started provider work before closing the identity ledger. */
  async stop(): Promise<void> {
    this.stopped = true
    await Promise.allSettled(this.running.values())
  }
}
