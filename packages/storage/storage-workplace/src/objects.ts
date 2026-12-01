/** Durable object metadata and the write journal for one private bucket. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workplace-identity'

type Actor = ReturnType<Context['workplace']['directory']['self']>
type Key = Branded<'WorkplaceObjectKey'>
const identity = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/u)
const meta = z.object({ org: identity, owner: identity, id: z.uuidv4(), size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u) })
const dated = meta.extend({ createdAt: z.int().nonnegative().optional(), retention: z.literal(true).optional() })
const rowSchema = z.discriminatedUnion('state', [
  dated.extend({ state: z.literal('uploading'), bytes: z.base64() }),
  dated.extend({ state: z.enum(['ready', 'deleting', 'deleted']) }),
])
interface Retention { days(org: string): number | null; purge(org: string, id: string): Promise<void> }
type Meta = z.infer<typeof meta>
type Row = z.infer<typeof rowSchema>
const location = z.object({ bucket: z.string(), prefix: z.uuidv4() })

const manifest = z.object({ location: location.nullable() })

/** SQLite owns the version stamp and each atomic journal transition. */
export const objectDomain = defineDomain({ name: 'workplace_objects', version: 1, layout: 'per-record',
  tables: { objects: domainTable<Key, Row>(rowSchema) },
  global: { schema: manifest, initial: manifest.parse({ location: null }) },
})

/** A private object bucket. Operations either complete or leave a retryable journal entry. */
export interface Bucket {
  /** Test for an existing key without treating authorization failures as absence.
   * @param key Internal tenant-qualified key.
   * @returns Whether an object exists.
   */
  has(key: string): Promise<boolean>
  /** Upload complete immutable content.
   * @param key Internal tenant-qualified key.
   * @param bytes Verified payload.
   */
  put(key: string, bytes: Buffer): Promise<void>
  /** Retrieve bytes within the recorded size.
   * @param key Internal tenant-qualified key.
   * @param size Expected byte count.
   * @returns Complete bounded content.
   */
  get(key: string, size: number): Promise<Buffer>
  /** Idempotently remove one object.
   * @param key Internal tenant-qualified key.
   */
  remove(key: string): Promise<void>
}

/** Public request failure carrying an HTTP status without tenant data. */
export class ObjectError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const keyOf = (org: string, id: string) => (org + '/' + id) as Key

/** Resource owner for immutable, private user objects in one organization. */
export class Objects {
  private tail = Promise.resolve()
  private prefix = ''
  constructor(private readonly db: Domain<typeof objectDomain>, private readonly bucket: Bucket,
    private readonly owns:(actor:Actor,owner:string,id:string)=>boolean=(actor,owner)=>actor.user===owner) {}

  /** Reconcile interrupted writes and verify committed objects before opening admission.
   * @param name Private bucket identifier.
   * @param retention Optional organization age policy and idempotent derived-record cleanup, run before opening admission.
   */
  async recover(name: string, retention?: Retention): Promise<void> {
    const binding = this.db.global.get().location
    if (!binding && this.rows.size) throw new Error('Missing workplace bucket binding; restore a coordinated backup')
    if (binding && binding.bucket !== name) throw new Error('Workplace bucket mismatch; verify the configured backup pair')
    this.prefix = binding?.prefix ?? randomUUID()
    if (!binding) await this.db.global.set({ location: { bucket: name, prefix: this.prefix } })
    for (const [key, row] of this.rows.entries()) {
      if (key !== keyOf(row.org, row.id)) throw new Error('Workplace object key mismatch; restore a coordinated backup')
      if (row.state === 'ready') await this.verified(row)
      if (row.state === 'deleted' && await this.bucket.has(this.path(row))) {
        throw new Error('Retired workplace object is present; reconcile the backup pair before reopening')
      }
    }
    for (const [key, row] of this.rows.entries()) {
      if (row.state === 'uploading' || row.state === 'deleting') {
        if (row.retention) {
          if (!retention) throw new Error('Object retention recovery requires governance')
          await retention.purge(row.org, row.id)
        }
        await this.finish(key, row)
      }
    }
    if (retention) await this.expire(retention)
  }

  /** Resume pending expiry and apply the current age limit under the object writer.
   * @param retention Organization rules and derived-record owners.
   */
  expire(retention: Retention): Promise<void> {
    return this.write(async () => {
      const now = Date.now()
      for (const [key, stored] of this.rows.entries()) {
        if (stored.state === 'uploading') continue
        if (stored.retention) {
          if (stored.state === 'deleting') {
            await retention.purge(stored.org, stored.id)
            await this.finish(key, stored)
          }
          continue
        }
        // Older records first acquire a known observation date before an expiry decision.
        if (stored.createdAt === undefined) {
          await this.rows.put(key, { ...stored, createdAt: now })
          continue
        }
        const days = retention.days(stored.org)
        if (days === null || stored.createdAt + days * 86_400_000 > now) continue
        const intent = { ...dated.parse(stored), state: 'deleting' as const, retention: true as const }
        await this.rows.put(key, intent)
        await retention.purge(stored.org, stored.id)
        await this.finish(key, intent)
      }
    })
  }

  private get rows() { return this.db.table('objects') }
  private path(row: Meta) { return this.prefix + '/' + keyOf(row.org, row.id) }
  private async verified(row: Row) {
    const bytes = await this.bucket.get(this.path(row), row.size)
    if (bytes.length !== row.size || digest(bytes) !== row.sha256) throw new Error('Workplace object integrity mismatch; check the backup pair')
    return bytes
  }
  private async finish(key: Key, row: Row) {
    const fields = dated.parse(row)
    if (row.state === 'uploading') {
      const bytes = Buffer.from(row.bytes, 'base64')
      if (bytes.length !== row.size || digest(bytes) !== row.sha256) throw new Error('Workplace journal integrity mismatch; restore the database')
      if (!await this.bucket.has(this.path(row))) await this.bucket.put(this.path(row), bytes)
      await this.verified(row)
      await this.rows.put(key, { ...fields, state: 'ready' })
    } else if (row.state === 'deleting') {
      if (await this.bucket.has(this.path(row))) {
        await this.verified(row)
        await this.bucket.remove(this.path(row))
      }
      await this.rows.put(key, { ...fields, state: 'deleted' })
    }
  }
  private write<T>(fn: () => Promise<T>) {
    const next = this.tail.then(fn)
    this.tail = next.then(() => {}, () => { /* Caller receives failure; the durable intent remains retryable. */ })
    return next
  }
  /** Check whether an existing shared resource still refers to the same live object.
   * @param org Organization owning the object.
   * @param owner Original uploader.
   * @param id Object ID.
   * @param hash Digest captured when sharing was enabled.
   * @returns Whether the committed source is still available.
   */
  available(org:string,owner:string,id:string,hash:string):boolean {
    const row=this.rows.get(keyOf(org,id))
    return row?.state==='ready' && row.owner===owner && row.sha256===hash
  }
  private owned(actor: Actor, id: string) {
    const row = this.rows.get(keyOf(actor.org, id))
    if (!row || !this.owns(actor,row.owner,id)) throw new ObjectError(404, 'object-not-found')
    return row
  }

  /** List a bounded page of committed records owned by the current account.
   * @param actor Authenticated owner.
   * @param after Last object ID consumed.
   * @param limit Maximum records per page.
   * @returns Metadata and the cursor for a remaining page.
   */
  list(actor: Actor, after: string, limit: number): { items: Meta[]; next: string | null } {
    const visible = Array.from(this.rows.entries(), ([, row]) => row).filter(row =>
      row.state === 'ready' && row.org === actor.org && this.owns(actor,row.owner,row.id) && row.id > after)
    visible.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    const items = visible.slice(0, limit).map(row => meta.parse(row))
    return { items, next: visible.length > limit ? items.at(-1)?.id ?? null : null }
  }

  /** Read visible metadata.
   * @param actor Currently authenticated owner.
   * @param id Object identifier within the organization.
   * @returns Committed metadata.
   */
  metadata(actor: Actor, id: string): Meta {
    const row = this.owned(actor, id)
    if (row.state !== 'ready') throw new ObjectError(404, 'object-not-found')
    return meta.parse(row)
  }

  /** Accept a complete upload. Repeating the same ID and bytes is idempotent.
   * @param auth Current authorization at execution and response.
   * @param id Immutable object ID.
   * @param bytes Complete bounded input.
   * @returns Committed metadata.
   */
  upload(auth: () => Actor, id: string, bytes: Buffer): Promise<Meta> {
    return this.write(async () => {
      const actor = auth(), key = keyOf(actor.org, id), sha256 = digest(bytes)
      let row = this.rows.get(key)
      if (row) {
        if (!this.owns(actor,row.owner,id)) throw new ObjectError(404, 'object-not-found')
        if (row.sha256 !== sha256 || row.state === 'deleting' || row.state === 'deleted') throw new ObjectError(409, 'object-id-in-use')
      } else {
        row = { createdAt: Date.now(), org: actor.org, owner: actor.user, id, size: bytes.length, sha256, state: 'uploading', bytes: bytes.toString('base64') }
        await this.rows.put(key, row)
      }
      await this.finish(key, row)
      return this.metadata(auth(), id)
    })
  }

  /** Read and recheck ownership and visibility after storage I/O.
   * @param auth Current authorization, including a signed link's deadline.
   * @param id Object identifier.
   * @returns Verified private content.
   */
  async download(auth: () => Actor, id: string): Promise<Buffer> {
    const actor = auth(), row = this.owned(actor, id)
    if (row.state !== 'ready') throw new ObjectError(404, 'object-not-found')
    const bytes = await this.verified(row)
    this.metadata(auth(), id)
    return bytes
  }

  /** Retire an object ID and remove the remote content.
   * @param auth Current authorization.
   * @param id Object identifier.
   * @returns Resolves after the tombstone is durable.
   */
  remove(auth: () => Actor, id: string): Promise<void> {
    return this.write(async () => {
      const actor = auth(), key = keyOf(actor.org, id), row = this.owned(actor, id)
      if (row.state === 'deleted') return
      if (row.retention) throw new ObjectError(409, 'object-retiring')
      if (row.state === 'uploading') throw new ObjectError(409, 'upload-needs-retry')
      const intent = { ...dated.parse(row), state: 'deleting' as const }
      await this.rows.put(key, intent)
      await this.finish(key, intent)
    })
  }
}
