/** Single-writer job ledger. A terminal outcome is visible only after settlement and release. */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { paymentNotice } from './mobile/payment-receipt.ts'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Context } from '@deepseek-ai/cordis'
import { AccessError, type CompanyUsage,type WorkerEntry } from '@deepseek-ai/dsh-workplace-identity'
import { digest, leaseIdSchema, type ExecutionProvider, type WorkplaceWorkerSettings } from './provider.ts'

type Actor = ReturnType<Context['workplace']['directory']['self']>
type JobKey = Branded<'WorkplaceJobKey'>
const keyOf = (org: string, owner: string, id: string) => JSON.stringify([org, owner, id]) as JobKey
/** Document analysis request accepted by the worker. */
export const requestSchema = z
  .object({ text: z.string(), delaySeconds: z.number().int().nonnegative().default(0) })
  .strict()
const outcomes = z.enum(['succeeded', 'cancelled', 'review'])
const mobileSubmission = z.object({
  title: z.string().trim().min(1).max(200),
  filename: z.string().trim().min(1).max(200),
  submittedAt: z.iso.datetime(),
})
const rowSchema = z.object({
  meter: z.object({
    version: z.string(), units: z.int().positive(), reservedAt: z.iso.datetime(), settledAt: z.iso.datetime().optional(),
    refund: z.object({ by: z.string(), at: z.iso.datetime() }).optional(),
  }).optional(),
  department: z.string().optional(), createdAt:z.iso.datetime().optional(),
  generation: z.int().nonnegative().optional(),
  mobile: mobileSubmission.optional(),
  id: z.uuidv4(),
  org: z.string(),
  owner: z.string(),
  lease: leaseIdSchema,
  artifactId: z.uuidv4(),
  requestHash: z.string().regex(/^[0-9a-f]{64}$/u),
  textHash: z.string().regex(/^[0-9a-f]{64}$/u),
  text: z.string(),
  secret: z.string(),
  delaySeconds: z.number(),
  state: z.enum(['queued', 'starting', 'running', 'settling', 'succeeded', 'review', 'cancelled']),
  outcome: outcomes.nullable(),
  report: z.string().nullable(),
  startedAt: z.string().nullable(),
  heartbeatAt: z.number().nullable(),
  leaseUntil: z.number().nullable(),
})
type Row = z.infer<typeof rowSchema>
const global = z.object({
  provider: z.string().nullable(),
  prices: z.array(z.object({ version: z.string(), units: z.int().positive() })).optional(),
})
type StatementEntry = NonNullable<Row['meter']> & {
  id: string
  jobState: Row['state']
  state: 'refunded' | 'reserved' | 'settled' | 'released'
  unitsInUse: number
  reportSha256: string | null
}
function unitsInUse(row: Row) {
  return row.meter && !row.meter.refund && (active(row) || row.state === 'succeeded') ? row.meter.units : 0
}
/** Workplace job IDs, current leases and committed result records. */
export const jobDomain = defineDomain({
  name: 'workplace_jobs',
  version: 1,
  layout: 'per-record',
  tables: { payments: domainTable<Branded<'PaymentEvent'>, z.infer<typeof paymentNotice>>(paymentNotice), jobs: domainTable<JobKey, Row>(rowSchema) },
  global: { schema: global, initial: global.parse({ provider: null }) },
})

/** Owner-visible failure, carrying only a stable reason and HTTP status. */
export class JobError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}
function view(row: Row) {
  return {
    id: row.id,
    state: row.state,
    heartbeatAt: row.heartbeatAt,
    leaseUntil: row.leaseUntil,
    artifactId: row.state === 'succeeded' ? row.artifactId : null,
  }
}
const active = (row: Row) => row.state !== 'succeeded' && row.state !== 'review' && row.state !== 'cancelled'
function verify(row: Row, receipt: string) {
  const match = /^([0-9a-f]{64})\n((?:0|[1-9]\d*) (?:0|[1-9]\d*) (?:0|[1-9]\d*) ([0-9a-f]{64}))\n$/u.exec(receipt)
  const proof = match?.[1], report = match?.[2]
  if (!proof || !report || match[3] !== row.textHash) return null
  const expected = digest(row.secret + ':' + report)
  return timingSafeEqual(Buffer.from(proof), Buffer.from(expected)) ? report + '\n' : null
}
/** Each durable intent belongs to one tenant account, job and provider lease. */
export class Jobs {
  private tail = Promise.resolve()
  private get rows() {
    return this.db.table('jobs')
  }
  constructor(
    private readonly db: Domain<typeof jobDomain>,
    private readonly provider: ExecutionProvider,
    private readonly limits: Pick<WorkplaceWorkerSettings, 'maxPending' | 'maxDelaySeconds' | 'leaseMs' | 'metering'>,
    private readonly directory?: Context['workplace']['directory'],
    private readonly departmentOf?: (org:string,user:string) => string | undefined,
  ) {}
  /** Check the durable provider binding before admission or reconciliation. */
  async bind(): Promise<void> {
    const id = await this.provider.identity(),
      binding = this.db.global.get().provider
    if (!id || (binding !== null && binding !== id) || (binding === null && this.rows.size))
      throw new Error('Worker provider mismatch; reconcile the original environment')
    const original = this.db.global.get(), prices = original.prices ?? []
    const rate = this.limits.metering
    if (!rate && prices.length) throw new Error('Restore worker metering settings before reopening the ledger')
    const existing = prices.find(item => item.version === rate?.priceVersion)
    if (existing && rate && existing.units !== rate.unitsPerJob) throw new Error('Changed worker rate requires a new price version')
    if (rate && !existing)
      await this.db.global.set({ provider: id, prices: [...prices, { version: rate.priceVersion, units: rate.unitsPerJob }] })
    else if (binding === null) await this.db.global.set({ ...original, provider: id })
    for (const [key, row] of this.rows.entries()) {
      if (key !== keyOf(row.org, row.owner, row.id)) throw new Error('Job owner mismatch; restore the job ledger')
    }
  }
  private write<T>(fn: () => Promise<T>) {
    const next = this.tail.then(fn)
    this.tail = next.then(
      () => {},
      () => {
        /* The caller owns the error; durable intents remain in the ledger. */
      },
    )
    return next
  }
  private owned(actor: Actor, id: string) {
    const row = this.rows.get(keyOf(actor.org, actor.user, id))
    if (!row) throw new JobError(404, 'job-not-found')
    return row
  }
  private remaining(org: string): number {
    const limits = this.limits.metering?.organizationLimits
    const limit = limits && Object.hasOwn(limits, org) ? limits[org] ?? 0 : 0
    let available = BigInt(limit)
    for (const [, row] of this.rows.entries()) {
      if (row.org === org) available -= BigInt(unitsInUse(row))
    }
    return Number(available < 0n ? 0n : available)
  }
  /** Summarize job states and metered units for a company already authorized by the host.
   * @param org Authorized company.
   * @returns Current ledger totals with absent values when metering is disabled.
   */
  companyUsage(org: string): CompanyUsage {
    let queued = 0, running = 0, total = 0, units = 0
    for (const [, row] of this.rows.entries()) {
      if (row.org !== org) continue
      total++
      if (row.state === 'queued') queued++
      else if (active(row)) running++
      units += unitsInUse(row)
    }
    return { queued, running, total, used: this.limits.metering ? units : null,
      remaining: this.limits.metering ? this.remaining(org) : null }
  }
  /** Project job units without exposing input, artifacts or worker credentials.
   * @param org Authorized company.
   * @returns One redacted row per idempotent job.
   */
  entries(org:string):WorkerEntry[] {
    return Array.from(this.rows.entries(),([,row])=>row).filter(row=>row.org===org).map(row=>({
      id:row.id,user:row.owner,department:row.department ?? null,state:row.state,units:row.meter ? row.state==='succeeded' && !row.meter.refund ? row.meter.units : 0 : null,
      reserved:row.meter ? active(row) ? row.meter.units : 0 : null,
      rate:row.meter?.version ?? null,at:row.createdAt ?? row.meter?.reservedAt ?? row.startedAt,
    }))
  }
  /** Read this account’s internal job units and immutable settlement references.
   * @param actor Active workplace account.
   * @returns Personal entries and the current shared organization allowance.
   */
  statement(actor: Actor): { items: StatementEntry[]; remaining: number } {
    const items = Array.from(this.rows.entries()).flatMap<StatementEntry>(([, row]) => {
      if (row.org !== actor.org || row.owner !== actor.user || !row.meter) return []
      const state = row.meter.refund ? 'refunded' : active(row) ? 'reserved' : row.state === 'succeeded' ? 'settled' : 'released'
      return [{ id: row.id, jobState: row.state, state, ...row.meter, unitsInUse: unitsInUse(row),
        reportSha256: row.state === 'succeeded' && row.report !== null ? digest(row.report) : null }]
    }).sort((a, b) => b.reservedAt.localeCompare(a.reservedAt) || a.id.localeCompare(b.id))
    return { items, remaining: this.remaining(actor.org) }
  }
  /** Store an authenticated notice exactly once. Conflicting identities or amounts require operator review.
   * @param notice Validated notice from the deployment's payment adapter.
   */
  recordPayment(notice: z.infer<typeof paymentNotice>): Promise<void> {
    return this.write(async () => {
      const table = this.db.table('payments')
      const key = JSON.stringify([notice.provider, notice.event]) as Branded<'PaymentEvent'>
      const previous = table.get(key)
      if (previous) {
        if (JSON.stringify(paymentNotice.parse(previous)) !== JSON.stringify(paymentNotice.parse(notice))) throw new JobError(409, 'payment-event-conflict')
        return
      }
      if (!this.directory) throw new JobError(503, 'directory-unavailable')
      this.directory.admittedEnrollment(notice.org, notice.user)
      for (const [, item] of table.entries()) {
        if (item.provider !== notice.provider || item.order !== notice.order) continue
        if (item.org !== notice.org || item.user !== notice.user || item.amountMinor !== notice.amountMinor ||
          item.currency !== notice.currency || item.kind === notice.kind) throw new JobError(409, 'payment-order-conflict')
      }
      await table.put(key, notice)
    })
  }
  /** List this account's adapter notices without changing its job allowance.
   * @param actor Authenticated workplace member.
   * @returns Owner-only transaction references and amounts.
   */
  payments(actor: Actor): z.infer<typeof paymentNotice>[] {
    return Array.from(this.db.table('payments').entries(), ([, notice]) => notice).filter(n => n.org === actor.org && n.user === actor.user)
  }
  /** Return one settled job’s internal units once, inside its organization.
   * @param auth Current administrator authorization, checked inside the writer.
   * @param owner Original account.
   * @param id Job identifier.
   */
  refund(auth: () => Actor, owner: string, id: string): Promise<void> {
    return this.write(async () => {
      const actor = auth()
      if (actor.role !== 'admin') throw new JobError(403, 'administrator-required')
      const key = keyOf(actor.org, owner, id), row = this.rows.get(key)
      if (!row?.meter) throw new JobError(404, 'job-not-found')
      if (row.state !== 'succeeded') throw new JobError(409, 'job-not-settled')
      if (row.meter.refund) return
      await this.rows.put(key, { ...row, meter: { ...row.meter, refund: { by: actor.user, at: new Date().toISOString() } } })
    })
  }
  /** Read status without exposing task credentials, input data or worker identifiers.
   * @param actor Active owner.
   * @param id Request ID.
   * @returns Current public job state.
   */
  status(actor: Actor, id: string): ReturnType<typeof view> {
    return view(this.owned(actor, id))
  }
  /** List an owner's mobile submissions using the same records as execution and recovery.
   * @param actor Active workplace account.
   * @returns Newest mobile tasks first, with their reviewed attachment and current state.
   */
  mobileHistory(actor: Actor): (ReturnType<typeof view> & z.infer<typeof mobileSubmission>)[] {
    return Array.from(this.rows.entries()).flatMap(([, row]) =>
      row.mobile && row.org === actor.org && row.owner === actor.user ? [{ ...view(row), ...row.mobile }] : [],
    ).sort((a,b) => b.submittedAt.localeCompare(a.submittedAt) || a.id.localeCompare(b.id))
  }
  /** Retrieve a committed, immutable document report.
   * @param actor Active owner.
   * @param id Request ID.
   * @returns Private object ID and report text.
   */
  artifact(actor: Actor, id: string): { id: string; text: string } {
    const row = this.owned(actor, id)
    if (row.state !== 'succeeded' || row.report === null) throw new JobError(409, 'result-unavailable')
    return { id: row.artifactId, text: row.report }
  }
  /** Accept one immutable request; repeated delivery returns its existing state.
   * @param auth Live authorization at admission.
   * @param id Caller-chosen UUID.
   * @param input Validated document job.
   * @param mobile Reviewed attachment details for a mobile upload.
   * @returns Durable acknowledgement.
   */
  submit(auth: () => Actor, id: string, input: z.infer<typeof requestSchema>,
    mobile?: Pick<z.infer<typeof mobileSubmission>, 'title' | 'filename'>,
  ): Promise<ReturnType<typeof view>> {
    return this.write(async () => {
      const { org, user: owner } = auth(),
        key = keyOf(org, owner, id)
      if (input.delaySeconds > this.limits.maxDelaySeconds) throw new JobError(400, 'delay-exceeds-limit')
      const fields = [input.text, input.delaySeconds]
      if (mobile) fields.push(mobile.title, mobile.filename)
      const hash = digest(JSON.stringify(fields)), existing = this.rows.get(key)
      if (existing) {
        if (existing.requestHash !== hash) throw new JobError(409, 'job-id-in-use')
        return view(existing)
      }
      if (Array.from(this.rows.entries()).filter(([, r]) => active(r)).length >= this.limits.maxPending)
        throw new JobError(429, 'worker-full')
      let generation: number | undefined
      if (this.directory?.governed) {
        generation = this.directory.admittedEnrollment(org, owner).generation
        const limit = this.directory.rules(org).maxActiveJobs
        const used = Array.from(this.rows.entries()).filter(([, r]) => r.org === org && active(r)).length
        if (limit !== null && used >= limit) throw new JobError(429, 'organization-job-quota')
      }
      const rate = this.limits.metering
      if (rate && (!rate.acceptNewJobs || rate.unitsPerJob > this.remaining(org)))
        throw new JobError(429, 'worker-units-unavailable')
      const row: Row = {
        department:this.departmentOf?.(org,owner), createdAt:new Date().toISOString(),
        ...(rate ? { meter: { version: rate.priceVersion, units: rate.unitsPerJob, reservedAt: new Date().toISOString() } } : {}),
        ...(generation === undefined ? {} : { generation }),
        ...(mobile ? { mobile: { ...mobile, submittedAt:new Date().toISOString() } } : {}),
        id,
        org,
        owner,
        lease: leaseIdSchema.parse(randomUUID()),
        artifactId: randomUUID(),
        requestHash: hash,
        textHash: digest(input.text),
        ...input,
        secret: randomBytes(32).toString('hex'),
        state: 'queued',
        outcome: null,
        report: null,
        startedAt: null,
        heartbeatAt: null,
        leaseUntil: null,
      }
      await this.rows.put(key, row)
      return view(row)
    })
  }
  /** Persist cancellation before releasing any resources.
   * @param auth Live authorization at cancellation.
   * @param id Request ID.
   * @returns Current state, including pending cleanup.
   */
  cancel(auth: () => Actor, id: string): Promise<ReturnType<typeof view>> {
    return this.write(async () => {
      const row = this.owned(auth(), id)
      if (!active(row) || row.state === 'settling') return view(row)
      const next = { ...row, state: 'settling' as const, outcome: 'cancelled' as const }
      await this.rows.put(keyOf(row.org, row.owner, id), next)
      return view(next)
    })
  }
  /** Reconcile each active lease independently. Transient failures retain durable state.
   * @param failed Operator diagnostic for an unavailable provider operation.
   */
  async tick(failed: (error: unknown) => void): Promise<void> {
    await this.write(async () => {
      if (!this.rows.size) return
      if ((await this.provider.identity()) !== this.db.global.get().provider)
        throw new Error('Worker provider changed; restore the bound environment')
      const present = await this.provider.resources()
      for (const [key, row] of this.rows.entries()) {
        try {
          if (active(row)) await this.advance(key, row)
          else if (present.has(row.lease)) await this.provider.release(row.lease)
        } catch (error) {
          failed(error)
        }
      }
    })
  }
  private async advance(key: JobKey, row: Row) {
    const now = Date.now()
    const allowed = () => {
      if (!this.directory?.governed || row.state === 'settling') return true
      try {
        return this.directory.admittedEnrollment(row.org, row.owner).generation === row.generation
          && this.directory.rules(row.org).maxActiveJobs !== 0
      } catch (error) {
        if (error instanceof AccessError) return false
        throw error
      }
    }
    const cancel = () => this.rows.put(key, { ...row, state: 'settling', outcome: 'cancelled' })
    if (!allowed()) return cancel()
    if (row.state === 'queued') {
      await this.rows.put(key, { ...row, state: 'starting', leaseUntil: now + this.limits.leaseMs })
      if (!allowed()) return cancel()
      await this.provider.create({
        lease: row.lease,
        secret: row.secret,
        text: row.text,
        delaySeconds: row.delaySeconds,
      })
      return
    }
    if (row.state === 'settling') {
      if (!row.outcome) throw new Error('Missing job settlement decision')
      await this.provider.release(row.lease)
      await this.rows.put(key, { ...row, state: row.outcome, leaseUntil: null, secret: '', text: '',
        ...(row.meter ? { meter: { ...row.meter, settledAt: new Date().toISOString() } } : {}) })
      return
    }
    const obs = await this.provider.observe(row.lease)
    if (obs.state === 'created' && row.state === 'starting' && now < (row.leaseUntil ?? 0)) {
      // Persist the start fence before the call. A lost acknowledgement cannot start the task twice.
      await this.rows.put(key, { ...row, state: 'running', text: '' })
      if (!allowed()) return cancel()
      await this.provider.start(row.lease)
      return
    }
    const sameRun =
      (obs.state === 'running' || obs.state === 'exited') && (row.startedAt === null || row.startedAt === obs.startedAt)
    if (sameRun && obs.state === 'running' && row.state === 'running' && now < (row.leaseUntil ?? 0)) {
      await this.rows.put(key, {
        ...row,
        startedAt: obs.startedAt,
        heartbeatAt: now,
        leaseUntil: now + this.limits.leaseMs,
      })
      return
    }
    const report = sameRun && obs.state === 'exited' && row.state === 'running' ? verify(row, obs.receipt) : null
    await this.rows.put(key, {
      ...row,
      state: 'settling',
      outcome: report !== null ? 'succeeded' : 'review',
      report,
      text: '',
      secret: '',
    })
  }
}
