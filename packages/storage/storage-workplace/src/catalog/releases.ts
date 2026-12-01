/** Organization-reviewed npm releases, stored once per package and exact version. */
import { purgeCatalog } from '../retention.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { z } from 'zod'
import { ObjectError, type Objects } from '../objects.ts'
import { catalogManifest, inspectArchive, type catalogSettings } from './archive.ts'

type Directory = Context['workplace']['directory']
type Key = Branded<'WorkplaceCatalogRelease'>
const category = z.enum(['expert', 'skill', 'template', 'connector'])
const stage = z.enum(['submitted', 'approved', 'published', 'withdrawn', 'rejected'])
const record = z.object({
  org: z.string(),
  owner: z.string(),
  generation: z.int(),
  object: z.uuidv4(),
  sha256: z.string(),
  title: z.string(),
  category,
  manifest: catalogManifest,
  integrity: z.string(),
  state: stage,
  reviewer: z.string().nullable(),
  publishedAt: z.int().nullable(),
})
const reservation = record.pick({ org: true, owner: true, category: true }).extend({
  state: z.literal('retired'), manifest: catalogManifest.pick({ name: true, version: true }),
})
const stored = z.union([record, reservation])
type Release = z.infer<typeof record>
const kind = z.enum(['approve', 'reject', 'publish', 'withdraw'])
/** A moderator acts on the exact archive identified by name, version and digest. */
export const decision = z
  .object({ action: kind, name: z.string(), version: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/u) })
  .strict()
/** A member chooses an immutable, privately owned object and its listing category. */
export const submission = z.object({ object: z.uuidv4(), category, title: z.string().trim().min(1).max(120) }).strict()
/** Durable review history with tombstones for withdrawn and rejected versions. */
export const catalogDomain = defineDomain({
  name: 'workplace_catalog',
  version: 1,
  layout: 'per-record',
  tables: { releases: domainTable<Key, z.infer<typeof stored>>(stored) },
})
const missing = () => new ObjectError(404, 'catalog-version-unavailable')
const denied = () => new ObjectError(403, 'catalog-permission-denied')

/** One catalog serves only approved releases in the configured organization and namespace. */
export class Catalog {
  private tail = Promise.resolve()
  constructor(
    private readonly db: Domain<typeof catalogDomain>,
    private readonly objects: Objects,
    private readonly directory: Directory,
    private readonly settings: z.infer<typeof catalogSettings>,
  ) {}
  /** Remove references to an expired object in the same write queue as user changes.
   * @param org Source organization.
   * @param id Expired object.
   */
  purge(org: string, id: string): Promise<void> {
    return this.serialize(() => purgeCatalog(this.db, org, id))
  }
  private get rows() {
    return this.db.table('releases')
  }
  private key(name: string, version: string) {
    return JSON.stringify([this.settings.organization, name, version]) as Key
  }
  private actor(token: string) {
    const actor = this.directory.self(token)
    if (actor.org !== this.settings.organization) throw denied()
    return actor
  }
  private entries() {
    return Array.from(this.rows.entries(), ([, row]) => row).filter(
      r => r.org === this.settings.organization && r.manifest.name.startsWith(this.settings.scope + '/'),
    )
  }
  private serialize(change: () => Promise<void>) {
    const next = this.tail.then(change)
    this.tail = next.catch(() => {
      /* The requester receives the journal failure. */
    })
    return next
  }
  private owner(row: Release) {
    const enrollment = this.directory.enrolledMember(row.org, row.owner)
    if (enrollment.generation !== row.generation || !this.objects.available(row.org, row.owner, row.object, row.sha256))
      throw missing()
    return enrollment.member
  }
  /** Read moderation metadata for an administrator or the submitting member.
   * @param token Management login.
   * @returns Visible immutable package facts and workflow state.
   */
  reviews(token: string): Release[] {
    const actor = this.actor(token)
    return this.entries().filter((r): r is Release => r.state !== 'retired').filter(r => actor.role === 'admin' || r.owner === actor.user)
  }
  /** Verify and reserve one release without making it installable.
   * @param token Submitter login.
   * @param input Archive reference and listing fields.
   */
  submit(token: string, input: z.infer<typeof submission>): Promise<void> {
    return this.serialize(async () => {
      const auth = () => this.actor(token)
      const bytes = await this.objects.download(auth, input.object)
      const facts = await inspectArchive(bytes, this.settings)
      const actor = auth(),
        { sha256 } = this.objects.metadata(actor, input.object)
      const { name, version } = facts.manifest,
        key = this.key(name, version)
      const releases = this.entries().filter(r => r.manifest.name === name)
      if (releases.some(r => r.owner !== actor.user || r.category !== input.category)) throw denied()
      const prior = this.rows.get(key)
      if (prior && prior.state !== 'retired' && prior.object === input.object && prior.title === input.title) return
      if (prior) throw new ObjectError(409, 'catalog-version-reserved')
      if (releases.length >= this.settings.maxVersions) throw new ObjectError(409, 'catalog-version-limit')
      const { generation } = this.directory.enrolledMember(actor.org, actor.user)
      await this.rows.put(key, {
        ...facts,
        ...input,
        org: actor.org,
        owner: actor.user,
        generation,
        sha256,
        state: 'submitted',
        reviewer: null,
        publishedAt: null,
      })
    })
  }
  /** Apply one exact-version decision under the active administrator login.
   * @param token Administrator login.
   * @param op Requested transition and reviewed digest.
   */
  change(token: string, op: z.infer<typeof decision>): Promise<void> {
    return this.serialize(async () => {
      const actor = this.actor(token)
      if (actor.role !== 'admin') throw denied()
      const key = this.key(op.name, op.version),
        row = this.rows.get(key)
      if (!row || row.state === 'retired' || !op.name.startsWith(this.settings.scope + '/')) throw missing()
      if (row.sha256 !== op.sha256) throw new ObjectError(409, 'catalog-digest-mismatch')
      if (row.owner === actor.user && op.action !== 'withdraw') throw denied()
      const transitions = {
        approve: ['submitted', 'approved'],
        reject: ['submitted', 'rejected'],
        publish: ['approved', 'published'],
        withdraw: ['published', 'withdrawn'],
      } as const
      const [from, to] = transitions[op.action]
      if (row.state === to) return
      if (row.state !== from) throw new ObjectError(409, 'catalog-invalid-transition')
      if (to === 'approved' || to === 'published') this.owner(row)
      await this.rows.put(key, {
        ...row,
        state: to,
        reviewer: to === 'approved' || to === 'rejected' ? actor.user : row.reviewer,
        publishedAt: to === 'published' ? Math.floor(Date.now() / 1000) : row.publishedAt,
      })
    })
  }
  /** List active versions for the consumer index and registry.
   * @returns Published packages whose exact source remains available.
   */
  published(): (Release & { publishedAt: number })[] {
    return this.entries().filter((row): row is Release & { publishedAt: number } => {
      if (row.state !== 'published' || row.publishedAt === null) return false
      try {
        this.owner(row)
        return true
      } catch (error) {
        if (error instanceof AccessError || error instanceof ObjectError) return false
        throw error
      }
    })
  }
  /** Download the reviewed artifact, rechecking visibility after object I/O.
   * @param name Scoped package name.
   * @param version Exact version.
   * @param token Optional administrator or submitter login for private review.
   * @returns Verified npm tarball.
   */
  bytes(name: string, version: string, token?: string): Promise<Buffer> {
    const key = this.key(name, version)
    const visible = () => {
      const actor = token === undefined ? undefined : this.actor(token)
      const row = this.rows.get(key)
      if (!row || row.state === 'retired' || !name.startsWith(this.settings.scope + '/')) throw missing()
      if (actor) {
        if (actor.role !== 'admin' && actor.user !== row.owner) throw missing()
      } else {
        if (row.state === 'withdrawn') throw new ObjectError(410, 'catalog-version-withdrawn')
        if (row.state !== 'published') throw missing()
      }
      return row
    }
    return this.objects.download(() => this.owner(visible()), visible().object)
  }
}
