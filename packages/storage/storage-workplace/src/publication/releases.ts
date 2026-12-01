/** Owner-reviewed static releases backed by immutable workplace objects. */
import { createHash } from 'node:crypto'
import { miniContent, miniProject } from './mini.ts'
import { purgeSites } from '../retention.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { ObjectError, type Objects } from '../objects.ts'

type Directory = Context['workplace']['directory']
type Auth = () => ReturnType<Directory['self']>
type SiteKey = Branded<'WorkplaceSiteId'>
const version = z.object({ object: z.uuidv4(), sha256: z.string().regex(/^[a-f0-9]{64}$/u) })
const record = z.object({
  id: z.uuidv4(),
  title: z.string(),
  owner: z.string(),
  org: z.string(),
  revision: z.int().nonnegative(),
  versions: z.array(version),
  live: z.object({ object: z.uuidv4(), origin: z.string(), generation: z.int() }).nullable(),
})
type Site = z.infer<typeof record>
const id = z.uuidv4()
const base = { site: id, revision: z.int().nonnegative() }
/** Version-specific publication requests; publication never implicitly selects the latest draft. */
export const releaseChange = z.discriminatedUnion('action', [
  z.object({ ...base, action: z.literal('stage'), title: z.string().trim().min(1).max(120), object: id }).strict(),
  z.object({ ...base, action: z.literal('publish'), object: id }).strict(),
  z.object({ ...base, action: z.literal('withdraw') }).strict(),
])
/** Releases and their active pointers share one atomic record per site. */
export const publicationDomain = defineDomain({
  name: 'workplace_publications',
  version: 1,
  layout: 'per-record',
  tables: { mini: domainTable<SiteKey, z.infer<typeof miniContent>[]>(z.array(miniContent)), sites: domainTable<SiteKey, Site>(record) },
})
const absent = () => new ObjectError(404, 'release-unavailable')

/** Serializes owner changes and checks the selected release again after retrieving private bytes. */
export class Releases {
  private tail = Promise.resolve()
  constructor(
    private readonly db: Domain<typeof publicationDomain>,
    private readonly objects: Objects,
    private readonly directory: Directory,
    private readonly versionLimit: number,
  ) {}
  /** Enumerate the current member's private project exports in version order.
   * @param auth Live member login.
   * @returns Ordered version numbers, display titles and package digests.
   */
  miniVersions(auth: Auth): { version: number; title: string; sha256: string }[] {
    const { org, user } = auth()
    return (this.db.table('mini').get(JSON.stringify([org, user]) as SiteKey) ?? []).map((item, i) => ({
      version: i+1, title: item.title, sha256: createHash('sha256').update(miniProject(item)).digest('hex'),
    }))
  }
  /** Save a private project version from an observed revision. Repeating the same save is idempotent.
   * @param auth Live member login.
   * @param base Number of versions last observed.
   * @param content Owner-reviewed project fields.
   */
  saveMini(auth: Auth, base: number, content: z.infer<typeof miniContent>): Promise<void> {
    return this.write(async () => {
      const { org, user } = auth(), key = JSON.stringify([org, user]) as SiteKey
      const table = this.db.table('mini'), versions = table.get(key) ?? []
      const previous = versions.at(-1)
      if (base === versions.length - 1 && previous?.title === content.title && previous.body === content.body) return
      if (base !== versions.length || versions.length >= this.versionLimit) throw new ObjectError(409,'version-conflict')
      await table.put(key, [...versions,content])
    })
  }
  /** Reproduce the ZIP for an immutable version owned by the current member.
   * @param auth Current owner login.
   * @param version One-based version number.
   * @returns The project's original ZIP bytes.
   */
  exportMini(auth: Auth, version: number): Uint8Array {
    const { org, user } = auth()
    const content = this.db.table('mini').get(JSON.stringify([org, user]) as SiteKey)?.[version-1]
    if (!content) throw absent()
    return miniProject(content)
  }
  /** Remove references to an expired object in the same write queue as user changes.
   * @param org Source organization.
   * @param id Expired object.
   */
  purge(org: string, id: string): Promise<void> {
    return this.write(() => purgeSites(this.db, org, id))
  }
  private get sites() {
    return this.db.table('sites')
  }
  private owned(auth: Auth, site: string) {
    const user = auth(),
      row = this.sites.get(site as SiteKey)
    if (row && (row.org !== user.org || row.owner !== user.user)) throw absent()
    return row
  }
  private visible(row: Site, origin: string | null) {
    const live = row.live
    return live?.origin === origin &&
      this.directory.admittedEnrollment(row.org, row.owner).generation === live.generation &&
      this.objects.available(
        row.org,
        row.owner,
        live.object,
        row.versions.find(v => v.object === live.object)?.sha256 ?? '',
      )
      ? live.object
      : null
  }
  /** List this owner's releases and the version currently served at this site origin.
   * @param auth Current management login.
   * @param origin Dedicated publication origin.
   * @returns Owned release metadata without private storage credentials.
   */
  list(
    auth: Auth,
    origin: string | null,
  ): { id: string; title: string; revision: number; versions: Site['versions']; active: string | null }[] {
    const actor = auth()
    return Array.from(this.sites.entries(), ([, row]) => row)
      .filter(r => r.owner === actor.user && r.org === actor.org)
      .map(r => ({
        id: r.id,
        title: r.title,
        revision: r.revision,
        versions: r.versions,
        active: this.visible(r, origin),
      }))
  }
  /** Stage a verified UTF-8 HTML object, switch to a reviewed version or withdraw the site.
   * @param auth Current management login.
   * @param op Explicit action and last observed revision.
   * @param origin Verified hosting origin, or null when only previews are available.
   */
  change(auth: Auth, op: z.infer<typeof releaseChange>, origin: string | null): Promise<void> {
    return this.write(async () => {
      const actor = auth()
      const row = this.owned(auth, op.site) ?? {
        id: op.site,
        org: actor.org,
        owner: actor.user,
        title: '',
        revision: 0,
        versions: [],
        live: null,
      }
      if (row.revision !== op.revision) {
        if (op.action === 'stage' && row.revision === op.revision + 1 &&
          row.versions.at(-1)?.object === op.object && row.title === op.title) return
        throw new ObjectError(409, 'revision-conflict')
      }
      let updated: Site
      if (op.action === 'stage') {
        const bytes = await this.objects.download(auth, op.object)
        let html: string
        try {
          html = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch (_error) {
          throw new ObjectError(415, 'expected-html')
        }
        if (!/^\s*(?:<!doctype\s+html\s*>|<(?:html|head|body)[\s>])/iu.test(html) || html.includes('\0'))
          throw new ObjectError(415, 'expected-html')
        const meta = this.objects.metadata(auth(), op.object)
        if (row.versions.some(v => v.object === op.object)) throw new ObjectError(409, 'version-exists')
        if (row.versions.length >= this.versionLimit) throw new ObjectError(409, 'version-limit')
        updated = { ...row, title: op.title, versions: [...row.versions, { object: op.object, sha256: meta.sha256 }] }
      } else {
        if (!row.revision) throw absent()
        if (op.action === 'withdraw') updated = { ...row, live: null }
        else {
          if (!origin) throw new ObjectError(503, 'hosting-unavailable')
          const selected = row.versions.find(v => v.object === op.object)
          if (!selected || this.objects.metadata(auth(), op.object).sha256 !== selected.sha256) throw absent()
          const { generation } = this.directory.admittedEnrollment(row.org, row.owner)
          updated = { ...row, live: { object: op.object, generation, origin } }
        }
      }
      await this.sites.put(row.id as SiteKey, { ...updated, revision: row.revision + 1 })
    })
  }
  private write(change: () => Promise<void>) {
    const next = this.tail.then(change)
    this.tail = next.catch(() => {
      /* The requesting management client receives the failure. */
    })
    return next
  }
  /** Retrieve one draft only while its issuing login still owns it.
   * @param auth Live preview authorization checked before and after storage I/O.
   * @param site Site identifier.
   * @param object Selected immutable version.
   * @returns Verified HTML bytes.
   */
  preview(auth: Auth, site: string, object: string): Promise<Buffer> {
    if (!this.owned(auth, site)?.versions.some(v => v.object === object)) throw absent()
    return this.objects.download(auth, object)
  }
  /** Read the active version without granting a visitor a workplace identity.
   * @param site Public site identifier.
   * @param origin Configured public origin.
   * @returns Verified active HTML bytes.
   */
  async publicBytes(site: string, origin: string): Promise<Buffer> {
    const row = this.sites.get(site as SiteKey)
    if (!row?.live || row.live.origin !== origin) throw absent()
    const active = row.live
    const check = () => {
      const current = this.sites.get(site as SiteKey)
      const enrolled = this.directory.admittedEnrollment(row.org, row.owner)
      if (current?.revision !== row.revision || active.generation !== enrolled.generation) throw absent()
      return enrolled.member
    }
    return this.objects.download(check, active.object)
  }
}
