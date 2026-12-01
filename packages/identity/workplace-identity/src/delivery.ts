/** Authenticated desktop distribution backed by an operator-signed private package index. */
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'

const ident = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/u)
const platform = z.enum([
  'darwin-arm64',
  'darwin-x64',
  'win32-x64',
  'win32-arm64',
  'linux-arm64',
  'linux-x64',
  'linux-loong64',
])
const artifact = z
  .object({ id: ident, platform, version: ident, file: ident, sha256: z.string().regex(/^[a-f0-9]{64}$/u) })
  .strict()
const index = z
  .array(artifact)
  .refine(
    rows =>
      new Set(rows.map(row => row.id)).size === rows.length &&
      new Set(rows.map(row => row.platform + '/' + row.version)).size === rows.length,
  )
const policy = z.object({
  id: z.uuidv4(),
  org: z.string(),
  department: z.string(),
  channel: z.enum(['pilot', 'stable']),
  artifact,
  zoom: z.number().min(0.8).max(1.5),
  by: z.string(),
  at: z.iso.datetime(),
  paused: z.boolean(),
})
const receipt = z.object({
  policy: z.uuidv4(),
  org: z.string(),
  user: z.string(),
  generation: z.int(),
  device: z.string(),
  kind: z.enum(['download', 'installed', 'applied']),
  at: z.iso.datetime(),
})
type P = z.infer<typeof policy>
type Key = Branded<'WorkplaceDeliveryKey'>
/** The key file pins the Ed25519 publisher independent of the distribution directory. */
export const deliverySettings = z
  .object({
    directory: z.string().refine(isAbsolute),
    publicKey: z.string().refine(isAbsolute),
    heartbeatSeconds: z.int().positive(),
  })
  .strict()
/** Immutable scope changes and last-seen device receipts. */
export const deliveryDomain = defineDomain({
  name: 'workplace_desktop_delivery',
  version: 1,
  layout: 'per-record',
  tables: { policies: domainTable<Key, P>(policy), receipts: domainTable<Key, z.infer<typeof receipt>>(receipt) },
})

/** Installers are copied and verified before authenticated download. */
export class DesktopDelivery {
  private constructor(
    private readonly db: Domain<typeof deliveryDomain>,
    private readonly directory: Directory,
    private readonly group: GroupOffice,
    readonly settings: z.infer<typeof deliverySettings> | undefined,
    readonly artifacts: readonly z.infer<typeof artifact>[],
  ) {}
  /** Open the configured catalog and verify its exact bytes.
   * @param db Policy and receipt store.
   * @param directory Membership authority.
   * @param group Department authority.
   * @param settings Optional private package repository.
   * @returns Verified catalog, or an empty deployment when unconfigured.
   */
  static async open(
    db: Domain<typeof deliveryDomain>,
    directory: Directory,
    group: GroupOffice,
    settings?: z.infer<typeof deliverySettings>,
  ):Promise<DesktopDelivery> {
    if (!settings) return new DesktopDelivery(db, directory, group, undefined, [])
    const key = createPublicKey(await readFile(settings.publicKey))
    const bytes = await readFile(join(settings.directory, 'index.json'))
    const signature = await readFile(join(settings.directory, 'index.sig'))
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, signature))
      throw new Error('Desktop catalog signature validation failed')
    return new DesktopDelivery(db, directory, group, settings, index.parse(JSON.parse(bytes.toString('utf8'))))
  }
  private history(org: string) {
    return Array.from(this.db.table('policies').entries(), ([, p]) => p)
      .filter(p => p.org === org)
      .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  }
  /** Project company publication history for redacted operational audit.
   * @param org Authorized company.
   * @returns Policy references, timestamps and channels.
   */
  diagnostics(org:string):{ records:number;events:{ id:string;action:string;at:string }[] } {
    const events=this.history(org).map(row=>({ id:row.id,action:row.paused?'pause':row.channel,at:row.at }))
    return { records:events.length,events }
  }
  /** Inspect immutable policy history and independent receipt types.
   * @param token Administrator login.
   * @param org Authorized company.
   * @returns Scope revisions and latest employee or device receipts.
   */
  managed(token: string, org: string): { history:P[];receipts:(z.infer<typeof receipt> & { stale:boolean })[];revision:string } {
    this.group.managed(token, org)
    const history = this.history(org)
    const receipts = Array.from(this.db.table('receipts').entries(), ([, row]) => row)
      .filter(row => row.org === org)
      .map(row => ({
        ...row,
        stale:
          row.kind !== 'download' && Date.now() - Date.parse(row.at) > (this.settings?.heartbeatSeconds ?? 0) * 1000,
      }))
    return { history, receipts, revision: history.at(-1)?.id ?? '' }
  }
  /** Check active distribution references before the directory owner removes a department.
   * @param org Trusted company identifier.
   * @param department Department being removed.
   * @returns Whether the latest distribution for any platform still targets this department.
   */
  referencesDepartment(org: string, department: string): boolean {
    const history = this.history(org)
    return history.some(row => row.department === department && !row.paused &&
      history.findLast(p => p.department === department && p.artifact.platform === row.artifact.platform)?.id === row.id)
  }
  /** Publish a scope revision, suspend it, or restore a previously distributed package.
   * @param token Administrative session.
   * @param org Authorized company.
   * @param form Reviewed revision and target.
   */
  async change(token: string, org: string, form: URLSearchParams):Promise<void> {
    await this.directory.serialize(async () => {
      const state = this.managed(token, org)
      if (state.revision !== (form.get('revision') ?? '')) throw new AccessError(409)
      const action = form.get('operation'),
        actor = this.directory.self(token),
        dept = form.get('department') || ''
      let fields: Pick<P, 'department' | 'artifact' | 'channel' | 'zoom' | 'paused'>
      if (action === 'publish') {
        const selected = this.artifacts.find(row => row.id === form.get('artifact'))
        const channel = policy.shape.channel.safeParse(form.get('channel')),
          zoom = policy.shape.zoom.safeParse(Number(form.get('zoom')))
        if (
          !selected ||
          !channel.success ||
          !zoom.success ||
          (dept && !this.group.hierarchy(org).departments.some(row => row.id === dept))
        )
          throw new AccessError(400)
        fields = { department: dept, artifact: selected, channel: channel.data, zoom: zoom.data, paused: false }
      } else {
        const prior = state.history.find(row => row.id === form.get('id'))
        if (!prior) throw new AccessError(409)
        const latest = state.history.findLast(
          row => row.department === prior.department && row.artifact.platform === prior.artifact.platform,
        )
        if (
          (action === 'pause' && (prior !== latest || prior.paused)) ||
          (action === 'rollback' && (prior === latest || prior.paused)) ||
          (action !== 'pause' && action !== 'rollback')
        )
          throw new AccessError(409)
        fields = {
          department: prior.department,
          artifact: prior.artifact,
          channel: prior.channel,
          zoom: prior.zoom,
          paused: action === 'pause',
        }
      }
      if (
        !fields.paused &&
        !this.artifacts.some(row => row.id === fields.artifact.id && row.sha256 === fields.artifact.sha256)
      )
        throw new AccessError(409)
      const id = randomUUID(),
        at = new Date(Math.max(Date.now(), Date.parse(state.history.at(-1)?.at ?? '') + 1 || 0)).toISOString()
      await this.db.table('policies').put(id as Key, { ...fields, id, org, by: actor.user, at })
    })
  }
  /** Select the exact departmental pilot before the company default.
   * @param token Employee session.
   * @param target Target operating system and architecture.
   * @returns Effective private package and policy.
   */
  offer(token: string, target: string): (Pick<P,'id'|'channel'|'zoom'> & Pick<P['artifact'],'version'|'sha256'|'platform'>) | null {
    const actor = this.directory.self(token),
      dept = this.group.departmentOf(actor.org, actor.user),
      history = this.history(actor.org)
    const row =
      (dept && history.findLast(p => p.department === dept && p.artifact.platform === target)) ||
      history.findLast(p => !p.department && p.artifact.platform === target)
    if (!row || row.paused || !this.artifacts.some(a => a.id === row.artifact.id && a.sha256 === row.artifact.sha256))
      return null
    return {
      id: row.id,
      version: row.artifact.version,
      platform: row.artifact.platform,
      channel: row.channel,
      sha256: row.artifact.sha256,
      zoom: row.zoom,
    }
  }
  private async record(token: string, id: string, device: string, kind: z.infer<typeof receipt>['kind']) {
    const actor = this.directory.self(token),
      generation = this.directory.enrolledMember(actor.org, actor.user).generation
    const row = { policy: id, org: actor.org, user: actor.user, generation, device, kind, at: new Date().toISOString() }
    const key = (stage: string) =>
      createHash('sha256')
        .update(JSON.stringify([id, actor.user, generation, device, stage]))
        .digest('hex') as Key
    const receipts = this.db.table('receipts')
    if (kind === 'applied' && !receipts.get(key('installed'))) throw new AccessError(409)
    await receipts.put(key(kind), row)
  }
  /** Accept a packaged client's active version and separately applied policy report.
   * @param token Employee login.
   * @param form Current assignment and client observations.
   */
  async acknowledge(token: string, form: URLSearchParams):Promise<void> {
    await this.directory.serialize(async () => {
      const offer = this.offer(token, form.get('platform') ?? '')
      const kind = form.get('kind'),
        device = z.uuidv4().safeParse(form.get('device'))
      if (
        !offer ||
        offer.id !== form.get('id') ||
        offer.version !== form.get('version') ||
        !device.success ||
        (kind !== 'installed' && kind !== 'applied') ||
        (kind === 'applied' && Number(form.get('zoom')) !== offer.zoom)
      )
        throw new AccessError(409)
      await this.record(token, offer.id, device.data, kind)
    })
  }
  /** Verify the approved bytes and recheck scope immediately before serving.
   * @param token Employee login.
   * @param target Requested platform.
   * @param id Expected policy revision.
   * @param res Authenticated private response.
   */
  async download(token: string, target: string, id: string, res: ServerResponse):Promise<void> {
    const offer = this.offer(token, target)
    if (!this.settings || !offer || offer.id !== id) throw new AccessError(403)
    const row = this.history(this.directory.self(token).org).find(p => p.id === id)
    if (!row) throw new AccessError(409)
    const temp = await mkdtemp(join(tmpdir(), 'dsh-office-delivery-'))
    const copy = join(temp, 'package')
    try {
      await copyFile(join(this.settings.directory, row.artifact.file), copy)
      const hash = createHash('sha256')
      for await (const bytes of createReadStream(copy)) {
        if (!Buffer.isBuffer(bytes)) throw new Error('Unexpected package stream encoding')
        hash.update(bytes)
      }
      if (hash.digest('hex') !== row.artifact.sha256) throw new AccessError(409)
      if (this.offer(token, target)?.id !== id) throw new AccessError(403)
      res.setHeader('content-disposition', 'attachment; filename="' + row.artifact.file + '"')
      res.setHeader('content-type', 'application/octet-stream')
      await pipeline(createReadStream(copy), res)
      await this.record(token, id, '', 'download')
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
}
