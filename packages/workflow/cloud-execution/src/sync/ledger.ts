/** Private, account-scoped replicas and durable cloud occurrences. */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { MIN_EVERY_INTERVAL_SECONDS, resolveEveryOccurrence } from '@deepseek-ai/dsh-schedule'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { Jobs, JobError } from '../jobs.ts'
import { digest } from '../provider.ts'

const id = z.uuidv4()
const title = z.string().trim().min(1).max(200)
const text = z.string().max(8192)
const value = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('session'),
      title,
      messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text }).strict()).max(100),
    })
    .strict(),
  z.object({ kind: z.literal('expert'), title, instructions: text }).strict(),
  z
    .object({
      kind: z.literal('plan'),
      title,
      text,
      at: z.iso.datetime(),
      everySeconds: z.number().int().min(MIN_EVERY_INTERVAL_SECONDS).max(31536000).nullable(),
    })
    .strict(),
  z.object({ kind: z.literal('deleted') }).strict(),
])
/** A compare-and-set edit with a stable retry identity. */
export const mutation = z.object({ id, op: id, base: z.number().int().nonnegative(), value }).strict()
const entry = z.object({
  id,
  rev: z.number().int(),
  op: id,
  value,
  next: z.number().nullable(),
  generation: z.number().int(),
})
const run = z.object({
  id,
  plan: id,
  title,
  at: z.number(),
  text,
  generation: z.number().int(),
  rev: z.number().int(),
  state: z.enum(['pending', 'running', 'succeeded', 'review', 'cancelled', 'denied']),
})
const account = z.object({
  org: z.string(),
  user: z.string(),
  cursor: z.number().int(),
  entries: z.array(entry),
  runs: z.array(run),
})
const device = z.object({
  id,
  name: title,
  org: z.string(),
  user: z.string(),
  generation: z.number().int(),
  hash: z.string().regex(/^[a-f0-9]{64}$/u),
})
type Account = z.infer<typeof account>
type Device = z.infer<typeof device>
type Key = Branded<'SyncAccountKey'>
type DeviceKey = Branded<'SyncDeviceKey'>
const keyOf = (org: string, user: string) => JSON.stringify([org, user]) as Key
type Directory = Context['workplace']['directory']
/** Each account revision and its changed records commit together. Device secrets are hashed. */
export const syncDomain = defineDomain({
  name: 'workplace_sync',
  version: 1,
  layout: 'per-record',
  tables: {
    accounts: domainTable<Key, Account>(account),
    devices: domainTable<DeviceKey, Device>(device),
  },
})
const publicEntry = (e: z.infer<typeof entry>) => ({ id: e.id, rev: e.rev, value: e.value, next: e.next })
const publicRun = (r: z.infer<typeof run>) => ({
  id: r.id,
  plan: r.plan,
  title: r.title,
  at: r.at,
  state: r.state,
  rev: r.rev,
  href: r.state === 'succeeded' ? '/results/' + r.id : null,
})
/** Single writer for the sync API and the registered server deadline source. */
export class Ledger {
  private tail = Promise.resolve()
  private get devices() {
    return this.db.table('devices')
  }
  private get accounts() {
    return this.db.table('accounts')
  }
  constructor(
    private readonly db: Domain<typeof syncDomain>,
    private readonly directory: Directory,
    private readonly jobs: Pick<Jobs, 'submit' | 'status' | 'artifact'>,
    private readonly pollMs: number,
    private readonly wake: () => void,
  ) {}
  private write<T>(fn: () => Promise<T>) {
    const next = this.tail.then(fn)
    this.tail = next.then(
      () => {},
      () => {
        /* The initiating caller receives the write failure. */
      },
    )
    return next
  }
  /** Drain admitted mutations before closing the domain. */
  async drain(): Promise<void> {
    await this.tail
  }
  private authorize(org: string, user: string, generation: number) {
    const actor = this.directory.admittedEnrollment(org, user)
    if (actor.generation !== generation) throw new AccessError(403)
    return actor.member
  }
  private authenticate(token: string) {
    const [key, secret] = token.split('.')
    if (!key || !secret) throw new AccessError(401)
    const d = this.devices.get(key as DeviceKey)
    if (!d || !timingSafeEqual(Buffer.from(d.hash), Buffer.from(digest(secret)))) throw new AccessError(401)
    this.authorize(d.org, d.user, d.generation)
    return d
  }
  private data(d: Device): Account {
    return this.accounts.get(keyOf(d.org, d.user)) ?? { org: d.org, user: d.user, cursor: 0, entries: [], runs: [] }
  }
  /** Enroll a device after fresh workplace login.
   * @param session Short-lived sign-in handle.
   * @param name Owner-visible device name.
   * @returns Private device credential and its public ID.
   */
  enroll(session: string, name: string): Promise<{ id: string; token: string }> {
    return this.write(async () => {
      const { org, user } = this.directory.self(session),
        generation = this.directory.admittedEnrollment(org, user).generation
      const key = randomUUID(),
        secret = randomBytes(32).toString('hex')
      await this.devices.put(key as DeviceKey, { id: key, name, org, user, generation, hash: digest(secret) })
      return { id: key, token: key + '.' + secret }
    })
  }
  /** Revoke one of the account's registered devices.
   * @param token Requesting device.
   * @param key Public device ID.
   */
  revoke(token: string, key: string): Promise<void> {
    return this.write(async () => {
      const d = this.authenticate(token),
        other = this.devices.get(key as DeviceKey)
      if (!other || other.org !== d.org || other.user !== d.user) throw new JobError(404, 'missing-device')
      await this.devices.delete(key as DeviceKey)
    })
  }
  /** Read the latest revision of each item changed since an account cursor.
   * @param token Active device credential.
   * @param cursor Last fully applied account revision.
   * @returns Changes, notifications, live devices and the next cursor.
   */
  pull(token: string, cursor: number): {
    cursor: number
    entries: ReturnType<typeof publicEntry>[]
    runs: ReturnType<typeof publicRun>[]
    devices: Pick<Device, 'id' | 'name'>[]
  } {
    const d = this.authenticate(token),
      a = this.data(d)
    if (cursor > a.cursor) throw new JobError(409, 'reset-cursor')
    return {
      cursor: a.cursor,
      entries: a.entries.filter(x => x.rev > cursor).map(publicEntry),
      runs: a.runs.filter(x => x.rev > cursor).map(publicRun),
      devices: [...this.devices.entries()]
        .map(([, v]) => v)
        .filter(v => v.org === d.org && v.user === d.user && v.generation === d.generation)
        .map(v => ({ id: v.id, name: v.name }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    }
  }
  /** Commit an edit only against its expected record revision.
   * @param token Active device credential.
   * @param change Validated non-secret sync content.
   * @returns Committed record.
   */
  edit(token: string, change: z.infer<typeof mutation>): Promise<ReturnType<typeof publicEntry>> {
    return this.write(async () => {
      const d = this.authenticate(token),
        a = this.data(d),
        previous = a.entries.find(e => e.id === change.id)
      if (previous?.op === change.op && JSON.stringify(previous.value) === JSON.stringify(change.value))
        return publicEntry(previous)
      if ((previous?.rev ?? 0) !== change.base || previous?.op === change.op) throw new JobError(409, 'edit-conflict')
      if (
        previous &&
        previous.value.kind !== 'deleted' &&
        change.value.kind !== 'deleted' &&
        previous.value.kind !== change.value.kind
      )
        throw new JobError(400, 'invalid-kind')
      const next = change.value.kind === 'plan' ? Date.parse(change.value.at) : null
      if (next !== null && next <= Date.now()) throw new JobError(400, 'deadline-in-past')
      const record = {
        id: change.id,
        op: change.op,
        rev: a.cursor + 1,
        value: change.value,
        next,
        generation: d.generation,
      }
      await this.accounts.put(keyOf(d.org, d.user), {
        ...a,
        cursor: record.rev,
        entries: [...a.entries.filter(e => e.id !== record.id), record],
      })
      this.wake()
      return publicEntry(record)
    })
  }
  /** Read the actual worker artifact through its active owner.
   * @param token Device credential.
   * @param jobId Occurrence ID from a completed notification.
   * @returns Verified worker result.
   */
  result(token: string, jobId: string): string {
    const d = this.authenticate(token)
    if (!this.data(d).runs.some(r => r.id === jobId && r.state === 'succeeded'))
      throw new JobError(404, 'result-unavailable')
    return this.jobs.artifact(this.authorize(d.org, d.user, d.generation), jobId).text
  }
  /** Reserve due occurrences and reconcile the worker's immutable job IDs.
   * @param now Host clock in milliseconds.
   * @returns Next outstanding deadline across owners.
   */
  drive(now: number): Promise<number | undefined> {
    return this.write(async () => {
      let deadline = Infinity
      for (const [key, stored] of this.accounts.entries()) {
        let a = stored
        for (const e of a.entries) {
          if (e.value.kind !== 'plan' || e.next === null) continue
          if (e.next > now) {
            deadline = Math.min(deadline, e.next)
            continue
          }
          const occurrence =
            e.value.everySeconds === null
              ? { occurrenceAt: new Date(e.next).toISOString(), nextScheduledAt: undefined }
              : resolveEveryOccurrence(
                { scheduledAt: new Date(e.next).toISOString(), everySeconds: e.value.everySeconds },
                now,
              )
          const rev = a.cursor + 1,
            id = randomUUID()
          let state: 'pending' | 'denied' = 'pending'
          try {
            this.authorize(a.org, a.user, e.generation)
          } catch (error) {
            if (!(error instanceof AccessError)) throw error
            state = 'denied'
          }
          const next = state === 'pending' && occurrence.nextScheduledAt ? Date.parse(occurrence.nextScheduledAt) : null
          a = {
            ...a,
            cursor: rev,
            entries: a.entries.map(v => (v.id === e.id ? { ...v, rev, next } : v)),
            runs: [
              ...a.runs,
              {
                id,
                rev,
                title: e.value.title,
                plan: e.id,
                text: e.value.text,
                generation: e.generation,
                at: Date.parse(occurrence.occurrenceAt),
                state,
              },
            ],
          }
          await this.accounts.put(key, a)
          if (next !== null) deadline = Math.min(deadline, next)
        }
        for (const r of a.runs) {
          if (r.state !== 'pending' && r.state !== 'running') continue
          let state: z.infer<typeof run>['state']
          const auth = () => this.authorize(a.org, a.user, r.generation)
          try {
            const job =
              r.state === 'pending'
                ? await this.jobs.submit(auth, r.id, { text: r.text, delaySeconds: 0 })
                : this.jobs.status(auth(), r.id)
            state =
              job.state === 'succeeded' || job.state === 'review' || job.state === 'cancelled' ? job.state : 'running'
          } catch (error) {
            if (error instanceof AccessError) state = 'denied'
            else if (error instanceof JobError && error.status === 429) state = 'pending'
            else if (error instanceof JobError && (error.status === 409 || error.status === 404)) state = 'review'
            else throw error
          }
          if (state !== r.state) {
            const rev = a.cursor + 1
            a = { ...a, cursor: rev, runs: a.runs.map(x => (x.id === r.id ? { ...x, rev, state, text: '' } : x)) }
            await this.accounts.put(key, a)
          }
          if (state === 'running' || state === 'pending') deadline = Math.min(deadline, now + this.pollMs)
        }
      }
      return Number.isFinite(deadline) ? deadline : undefined
    })
  }
}
