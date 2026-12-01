/** Team grants, reviewed text and immutable accepted revisions for existing workplace objects. */
import { createHash, randomUUID } from 'node:crypto'
import { applyChange, markdown } from '@deepseek-ai/dsh-document-edit'
import { diff3Merge } from 'node-diff3'
import { z } from 'zod'
import { purgeLibrary } from '../retention.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { ObjectError, type Objects } from '../objects.ts'

const subject = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/u)
const id = z.uuidv4()
const revision = z.number().int().nonnegative()
const role = z.enum(['viewer', 'editor'])
const scope = z.union([id, z.literal('library')])
const grant = z.object({
  org: subject,
  owner: subject,
  scope,
  user: subject,
  role,
  invite: id,
  generation: revision,
  ownerGeneration: revision,
  state: z.enum(['pending', 'active', 'denied']),
})
const version = z.object({ text: z.string(), by: subject, at: z.iso.datetime() })
const suggestion = z.object({
  id,
  base: revision,
  text: z.string(),
  by: subject,
  state: z.enum(['pending', 'accepted', 'rejected']),
  reviewer: subject.optional(),
})
const doc = z.object({
  org: subject,
  owner: subject,
  id,
  name: z.string(),
  hash: z.string(),
  versions: z.array(version).min(1),
  comments: z.array(z.object({ id, by: subject, base: revision, text: z.string() })),
  suggestions: z.array(suggestion),
  receipts: z.array(z.object({ op: id, user: subject, digest: z.string() })),
})
type Doc = z.infer<typeof doc>
type Key = Branded<'WorkplaceCollaborationKey'>
const key = (...parts: string[]) => JSON.stringify(parts) as Key
type Directory = Context['workplace']['directory']
type Actor = ReturnType<Directory['self']>
type Auth = () => Actor
type Role = 'owner' | 'editor' | 'viewer'
/** Durable review state. Original bytes retain their existing object ID and private bucket location. */
export const teamDomain = defineDomain({
  name: 'workplace_collaboration',
  version: 1,
  layout: 'per-record',
  tables: {
    documents: domainTable<Key, Doc>(doc),
    grants: domainTable<Key, z.infer<typeof grant>>(grant),
  },
})
const common = { owner: subject, id, op: id }
const content = { ...common, base: revision, text: z.string() }
/** Validated HTTP and Agent mutations. The authenticated host supplies the author. */
export const operation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('publish'), ...content }).strict(),
  z.object({ kind: z.literal('suggest-selection'), ...content, start: revision, end: revision,
    expected: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('suggest'), ...content }).strict(),
  z.object({ kind: z.literal('comment'), ...content }).strict(),
  z.object({ kind: z.literal('review'), ...common, suggestion: id, accept: z.boolean() }).strict(),
])
/** An owner can delegate access to a document or its entire library. */
export const permission = z.object({ owner: subject, scope, user: subject, role: role.nullable() }).strict()
const failure = (status: number, code: string) => new ObjectError(status, code)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** Merge changes against their actual common revision. Overlapping edits require explicit review. */
function merge(base: string, draft: string, current: string): string {
  if (base === current || draft === current) return draft
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/gu) ?? []
  const blocks = diff3Merge(lines(draft), lines(base), lines(current))
  return blocks
    .map((block) => {
      if (block.conflict) throw failure(409, 'overlap')
      return block.ok.join('')
    })
    .join('')
}
/** One serial writer owns access changes, review decisions and accepted document versions. */
export class TeamLibrary {
  private tail = Promise.resolve()
  constructor(
    private readonly db: Domain<typeof teamDomain>,
    private readonly objects: Objects,
    private readonly directory: Directory,
    private readonly maxBytes: number,
    private readonly maxLines: number,
  ) {}
  /** Remove references to an expired object in the same write queue as user changes.
   * @param org Source organization.
   * @param id Expired object.
   */
  purge(org: string, id: string): Promise<void> {
    return this.write(() => purgeLibrary(this.db, org, id))
  }
  private get docs() {
    return this.db.table('documents')
  }
  private get grants() {
    return this.db.table('grants')
  }
  private write<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn)
    this.tail = run.then(
      () => {},
      () => {
        /* The caller receives the write error. */
      },
    )
    return run
  }
  /** Bind a migration to company sharing grants, source bytes and accepted revision content.
   * @param org Authorized company.
   * @returns SHA-256 of ordered records without returning employee document bodies.
   */
  migrationDigest(org:string):string {
    const grants=Array.from(this.grants.entries()).filter(([,g])=>g.org===org).sort(([a],[b])=>a<b?-1:a>b?1:0)
    const docs=Array.from(this.docs.entries()).filter(([,d])=>d.org===org).sort(([a],[b])=>a<b?-1:a>b?1:0)
    const hash=createHash('sha256')
    for (const row of grants) hash.update(JSON.stringify(row))
    for (const [key,doc] of docs) hash.update(JSON.stringify([key,doc.hash,doc.versions]))
    return hash.digest('hex')
  }

  /** Count company documents and project accepted revisions for operational audit.
   * @param org Authorized company.
   * @returns Company document count and revision references.
   */
  companyRecords(org:string):{ records:number;events:{ id:string;action:string;at:string }[] } {
    const docs=Array.from(this.docs.entries(),([,doc])=>doc).filter(doc=>doc.org===org)
    return { records:docs.length,events:docs.flatMap(doc=>doc.versions.map((v,i)=>({ id:doc.id+'/'+i,action:'revision',at:v.at }))) }
  }

  /** Drain accepted writes before releasing the domain. */
  async drain(): Promise<void> {
    await this.tail
  }
  private bounded(text: string) {
    if (text.includes('\0') || /\r(?!\n)/u.test(text) || (text.includes('\r\n') && /(?<!\r)\n/u.test(text))) throw failure(415, 'unsupported-format')
    if (Buffer.byteLength(text) > this.maxBytes || text.split('\n').length > this.maxLines)
      throw failure(413, 'document-limit')
  }
  private generation(org: string, user: string) {
    try {
      return this.directory.enrolledMember(org, user).generation
    } catch (error) {
      if (error instanceof AccessError && error.status === 403) return undefined
      throw error
    }
  }
  private access(a: Actor, d: Doc): Role | undefined {
    if (a.org !== d.org || !this.objects.available(d.org, d.owner, d.id, d.hash)) return
    const asset=this.directory.custody(a.org,'document',d.owner,d.id)
    if(asset ? a.user===asset.custodian && this.generation(a.org,a.user)===asset.generation : a.user===d.owner) return 'owner'
    const local = this.grants.get(key(a.org, d.owner, d.id, a.user))
    const g = local ?? (!asset || asset.custodian===d.owner && asset.generation===asset.originGeneration ? this.grants.get(key(a.org, d.owner, 'library', a.user)) : undefined)
    if (g?.state !== 'active') return
    return (
      g.generation === this.generation(a.org, a.user) &&
      g.ownerGeneration === (asset?.originGeneration ?? this.generation(a.org, d.owner))
    )
      ? g.role
      : undefined
  }
  private resolve(a: Actor, owner: string, id: string) {
    const d = this.docs.get(key(a.org, owner, id))
    const role = d && this.access(a, d)
    if (!d || !role) throw failure(404, 'not-shared')
    return { d, role }
  }
  /** Enable review on an immutable, owner-accessible UTF-8 object.
   * @param auth Current account check.
   * @param id Existing object ID.
   * @param name Original filename.
   */
  async share(auth: Auth, id: string, name: string): Promise<void> {
    if (!/\.(?:txt|md|markdown)$/iu.test(name)) throw failure(415, 'unsupported-format')
    await this.write(async () => {
      const a = auth(),
        meta = this.objects.metadata(a, id),
        k = key(a.org, a.user, id)
      if(meta.owner!==a.user) {this.resolve(a,meta.owner,id);return}
      if (this.docs.get(k)) return
      if (meta.size > this.maxBytes) throw failure(413, 'document-limit')
      const bytes = await this.objects.download(auth, id)
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      } catch (_error) {
        throw failure(415, 'unsupported-format')
      }
      this.bounded(text)
      this.objects.metadata(auth(), id)
      await this.docs.put(k, {
        org: a.org,
        owner: a.user,
        id,
        name,
        hash: meta.sha256,
        versions: [{ text, by: a.user, at: new Date().toISOString() }],
        comments: [],
        suggestions: [],
        receipts: [],
      })
    })
  }
  /** Read authorized document names and invitations for the signed-in account.
   * @param a Current member.
   * @returns Visible items and unresolved personal invitations.
   */
  list(a: Actor): {
    items: { id: string; owner: string; name: string; role: Role }[]
    invites: z.infer<typeof grant>[]
  } {
    const items = []
    for (const [, d] of this.docs.entries()) {
      const role = this.access(a, d)
      if (role) items.push({ id: d.id, owner: d.owner, name: d.name, role })
    }
    const invites = [...this.grants.entries()]
      .map(([, g]) => g)
      .filter(
        g =>
          g.org === a.org &&
          g.user === a.user &&
          g.state === 'pending' &&
          g.generation === this.generation(a.org, a.user) &&
          g.ownerGeneration === (this.directory.custody(a.org,'document',g.owner,g.scope)?.originGeneration ?? this.generation(a.org,g.owner)),
      )
    return { items, invites }
  }
  /** Open the accepted history and discussion using live resource permissions.
   * @param a Current member.
   * @param owner Library owner.
   * @param id Source object ID.
   * @returns Readable document, current role and owner-visible permissions.
   */
  read(a: Actor, owner: string, id: string): Omit<Doc, 'receipts'> & { role: Role; grants: z.infer<typeof grant>[] } {
    const { d, role } = this.resolve(a, owner, id)
    const { receipts: _receipts, ...visible } = d
    const grants =
      role === 'owner'
        ? [...this.grants.entries()]
          .map(([, g]) => g)
          .filter(g => g.org === a.org && g.owner === owner && (g.scope === id || (g.scope === 'library' && a.user===owner)))
        : []
    return { ...visible, role, grants }
  }
  /** Invite a member or immediately deny the selected resource.
   * @param auth Current grantor.
   * @param change Validated scope, member and requested role.
   */
  setPermission(auth: Auth, change: z.infer<typeof permission>): Promise<void> {
    return this.write(async () => {
      const a = auth()
      if(change.role!==null && !this.directory.allowsInvitations(a.org))throw failure(403,'invitation-unavailable')
      const asset=this.directory.custody(a.org,'document',change.owner,change.scope)
      if(change.user===a.user || (change.scope==='library'?a.user!==change.owner:this.resolve(a,change.owner,change.scope).role!=='owner')) throw failure(403,'owner-required')
      const { generation } = this.directory.enrolledMember(a.org, change.user)
      const ownerGeneration = asset?.originGeneration ?? this.directory.enrolledMember(a.org, a.user).generation
      await this.grants.put(key(a.org, change.owner, change.scope, change.user), {
        org: a.org,
        owner: change.owner,
        scope: change.scope,
        user: change.user,
        invite: randomUUID(),
        role: change.role ?? 'viewer',
        generation,
        ownerGeneration,
        state: change.role === null ? 'denied' : 'pending',
      })
    })
  }
  /** Claim the current invitation for its exact recipient.
   * @param auth Signed-in recipient.
   * @param invite Unique invitation handle.
   */
  acceptInvite(auth: Auth, invite: string): Promise<void> {
    return this.write(async () => {
      const a = auth()
      if(!this.directory.allowsInvitations(a.org))throw failure(403,'invitation-unavailable')
      const row = [...this.grants.entries()].find(
        ([, g]) => g.org === a.org && g.user === a.user && g.invite === invite,
      )
      if (!row) throw failure(404, 'invitation-unavailable')
      const [k, g] = row
      if (
        g.state === 'denied' ||
        g.generation !== this.directory.enrolledMember(a.org, a.user).generation ||
        g.ownerGeneration !== (this.directory.custody(a.org,'document',g.owner,g.scope)?.originGeneration ?? this.generation(a.org,g.owner))
      )
        throw failure(403, 'invitation-unavailable')
      await this.grants.put(k, { ...g, state: 'active' })
    })
  }
  /** Record a comment or suggestion, publish an editor's change, or apply the owner's review decision.
   * @param auth Current user or identity bound to the executing Agent.
   * @param change Document mutation with stable operation ID and expected base revision.
   */
  edit(auth: Auth, change: z.infer<typeof operation>): Promise<void> {
    return this.write(async () => {
      const a = auth(),
        { d, role } = this.resolve(a, change.owner, change.id)
      if (role === 'viewer' || (change.kind === 'review' && role !== 'owner')) throw failure(403, 'write-refused')
      const digest = sha(JSON.stringify(change)),
        seen = d.receipts.find(r => r.op === change.op)
      if (seen) {
        if (seen.user === a.user && seen.digest === digest) return
        throw failure(409, 'operation-conflict')
      }
      const next = { ...d }
      const publish = (base: number, text: string) => {
        const original = d.versions[base]
        if (!original) throw failure(409, 'unknown-version')
        const latest = d.versions.at(-1)
        if (!latest) throw new Error('Missing accepted document version')
        const merged = merge(original.text, text, latest.text)
        this.bounded(merged)
        next.versions = [...d.versions, { text: merged, by: a.user, at: new Date().toISOString() }]
      }
      if (change.kind === 'review') {
        const s = d.suggestions.find(s => s.id === change.suggestion)
        if (s?.state !== 'pending') throw failure(409, 'review-closed')
        if (change.accept) publish(s.base, s.text)
        next.suggestions = d.suggestions.map(row =>
          row.id === s.id ? { ...row, state: change.accept ? 'accepted' : 'rejected', reviewer: a.user } : row,
        )
      } else {
        const original = d.versions[change.base]
        if (!original) throw failure(409, 'unknown-version')
        this.bounded(change.text)
        if (change.kind === 'publish') publish(change.base, change.text)
        else if (change.kind === 'suggest' || change.kind === 'suggest-selection') {
          let text = change.text
          if (change.kind === 'suggest-selection') {
            if (!/\.(md|markdown)$/iu.test(d.name)) throw failure(415, 'unsupported-format')
            if (markdown.display(original.text).slice(change.start, change.end) !== change.expected) throw failure(409, 'overlap')
            try { text = applyChange(original.text, markdown.replace(original.text, change.start, change.end, change.text)) }
            catch (error) { if (error instanceof RangeError) throw failure(400, 'invalid-selection'); throw error }
            this.bounded(text)
          }
          next.suggestions = [
            ...d.suggestions,
            { id: change.op, by: a.user, base: change.base, text, state: 'pending' },
          ]
        } else next.comments = [...d.comments, { id: change.op, by: a.user, base: change.base, text: change.text }]
      }
      await this.docs.put(key(a.org, d.owner, d.id), {
        ...next,
        receipts: [...d.receipts, { op: change.op, user: a.user, digest }],
      })
    })
  }
}
