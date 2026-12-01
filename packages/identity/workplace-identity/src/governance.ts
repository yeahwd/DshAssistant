/** Company-scoped service credentials, document review permits and disclosure receipts. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { accountName } from './enterprise-state.ts'

const service = z.object({
  id: z.uuidv4(),
  name: accountName,
  hash: z.string().length(64),
  expires: z.iso.datetime(),
  revoked: z.boolean(),
})
const permit = z.object({
  id: z.uuidv4(),
  owner: accountName,
  reader: accountName,
  documentOwner:accountName.optional(),
  ownerGeneration: z.int(),
  readerGeneration: z.int(),
  document: z.uuidv4(),
  revision: z.int(),
  expires: z.iso.datetime(),
  revoked: z.boolean(),
})
const event = z.object({
  id: z.uuidv4(),
  at: z.iso.datetime(),
  actor: z.string(),
  action: z.string(),
  target: z.string(),
})
const data = z.object({ services: z.array(service), permits: z.array(permit), events: z.array(event) })
type CompanyKey = Branded<'WorkplaceGovernanceCompany'>
type State = z.infer<typeof data>
/** Each governance write commits its disclosure or credential receipt with the changed record. */
export const governanceDomain = defineDomain({
  name: 'workplace_governance',
  version: 1,
  layout: 'per-record',
  tables: { companies: domainTable<CompanyKey, State>(data) },
})
function expires(form: URLSearchParams) {
  const value = form.get('expires') ?? ''
  if (!z.iso.datetime().safeParse(value).success || Date.parse(value) <= Date.now()) throw new AccessError(400)
  return value
}
function live(entry: { revoked: boolean; expires: string }) {
  return !entry.revoked && Date.parse(entry.expires) > Date.now()
}
function digest(value: string) {
  return createHash('sha256').update(value).digest()
}

/** Read-only machine access and separate, version-specific consent from document owners. */
export class Governance {
  constructor(
    private readonly db: Domain<typeof governanceDomain>,
    private readonly directory: Directory,
    private readonly group: GroupOffice,
  ) {}
  private state(org: string): State {
    return this.db.table('companies').get(org as CompanyKey) ?? { services: [], permits: [], events: [] }
  }
  private async save(org: string, state: State, actor: string, action: string, target: string) {
    const receipt = { id: randomUUID(), at: new Date().toISOString(), actor, action, target }
    await this.db.table('companies').put(org as CompanyKey, { ...state, events: [...state.events, receipt] })
    return receipt.id
  }
  /** Read only credential metadata and disclosure receipts within the caller's audit authority.
   * @param token Current employee login.
   * @param org Selected company.
   * @returns Credential status and metadata-only events.
   */
  audit(
    token: string,
    org: string,
  ): { services: (Omit<State['services'][number], 'hash'> & { active: boolean })[]; events: State['events'] } {
    this.group.audit(token, org)
    const state = this.state(org)
    return {
      services: state.services.map(({ hash: _verifier, ...row }) => ({ ...row, active: live(row) })),
      events: state.events,
    }
  }
  /** Bind migration comparisons to live machine keys and document permits without exporting credentials.
   * @param token Current company administrator.
   * @param org Selected company.
   * @returns Non-secret fingerprints of issued permissions.
   */
  authority(token: string, org: string): { services: string[]; permits: string[] } {
    if (!this.directory.managesCompany(token, org)) throw new AccessError(403)
    const { services, permits } = this.state(org)
    return {
      services: services
        .filter(live)
        .map(row => digest(JSON.stringify(row)).toString('hex'))
        .sort(),
      permits: permits
        .filter(live)
        .map(row => digest(JSON.stringify(row)).toString('hex'))
        .sort(),
    }
  }
  /** Freeze revoked credential and document-permit identifiers for a recovery checkpoint.
   * @param token Company administrator.
   * @param org Company in the source snapshot.
   * @returns Deny-only identifiers.
   */
  revocations(token: string, org: string): { services: string[]; permits: string[] } {
    if (!this.directory.managesCompany(token, org)) throw new AccessError(403)
    const { services, permits } = this.state(org)
    return {
      services: services
        .filter(row => row.revoked)
        .map(row => row.id)
        .sort(),
      permits: permits
        .filter(row => row.revoked)
        .map(row => row.id)
        .sort(),
    }
  }

  /** Disable any restored permissions withdrawn on the authoritative source before activation.
   * @param token Company administrator.
   * @param org Restored company.
   * @param denied Source credential and permit IDs.
   */
  async replay(token: string, org: string, denied: { services: string[]; permits: string[] }): Promise<void> {
    await this.directory.serialize(async () => {
      if (
        !this.directory.managesCompany(token, org) ||
        this.group.resources().migration?.compareStage(org) !== 'closed'
      )
        throw new AccessError(403)
      const state = structuredClone(this.state(org))
      let updated = false
      for (const kind of ['services', 'permits'] as const) {
        const ids = new Set(denied[kind])
        for (const row of state[kind])
          if (ids.has(row.id) && !row.revoked) {
            row.revoked = true
            updated = true
          }
      }
      if (updated) await this.save(org, state, this.directory.self(token).user, 'replay-revocations', org)
    })
  }

  /** List permits owned by or issued to this enrollment.
   * @param token Current employee login.
   * @returns Document-specific grants visible to this account.
   */
  personal(token: string): State['permits'] {
    const actor = this.directory.self(token),
      gen = this.directory.enrolledMember(actor.org, actor.user).generation
    return this.state(actor.org).permits.filter(
      row =>
        live(row) &&
        ((row.owner === actor.user && row.ownerGeneration === gen) ||
          (row.reader === actor.user && row.readerGeneration === gen)),
    )
  }
  /** Apply one company command and audit before returning a secret or body.
   * @param token Current employee login.
   * @param org Explicit company.
   * @param form Service or review operation.
   * @returns Receipt and one-time secret or authorized document text, when applicable.
   */
  command(token: string, org: string, form: URLSearchParams): Promise<{ receipt: string; value?: string }> {
    return this.directory.serialize(async (): Promise<{ receipt: string; value?: string }> => {
      const actor = this.directory.self(token),
        op = form.get('operation'),
        id = form.get('id'),
        state = structuredClone(this.state(org))
      if (op === 'issue' || op === 'rotate' || op === 'disable') {
        if (!this.directory.managesCompany(token, org)) throw new AccessError(403)
        const value = randomBytes(32).toString('hex')
        let row = state.services.find(item => item.id === id)
        if (op === 'issue') {
          const name = accountName.safeParse(form.get('name'))
          if (!name.success || state.services.some(item => item.name === name.data && live(item)))
            throw new AccessError(400)
          row = { id: randomUUID(), name: name.data, hash: '', expires: expires(form), revoked: false }
          state.services.push(row)
        }
        if (!row || !live(row)) throw new AccessError(409)
        if (op === 'disable') row.revoked = true
        else row.hash = digest(value).toString('hex')
        const receipt = await this.save(org, state, actor.user, op, row.id)
        return op === 'disable' ? { receipt } : { receipt, value: 'svc_' + row.id + '.' + value }
      }
      if (actor.org !== org) throw new AccessError(403)
      if (op === 'consent') {
        const reader = this.directory.enrolledMember(org, form.get('reader') ?? ''),
          document = form.get('document') ?? ''
        if (
          reader.member.user === actor.user ||
          (reader.member.role !== 'admin' && !this.group.mapping?.auditors?.includes(reader.member.user))
        )
          throw new AccessError(403)
        const library = this.group.resources().library
        const owned=library?.list(actor).find(row=>row.id===document && (row.role==='owner' || (!row.role && row.owner===actor.user)))
        if(!library || !owned)throw new AccessError(403)
        const source = library.read(actor, owned.owner, document)
        const grant = {
          id: randomUUID(),
          owner: actor.user, documentOwner:owned.owner,
          reader: reader.member.user,
          ownerGeneration: this.directory.enrolledMember(org, actor.user).generation,
          readerGeneration: reader.generation,
          document,
          revision: source.revision,
          expires: expires(form),
          revoked: false,
        }
        state.permits.push(grant)
        return { receipt: await this.save(org, state, actor.user, op, grant.id) }
      }
      const grant = state.permits.find(row => row.id === id)
      if (
        !grant ||
        !live(grant) ||
        this.directory.enrolledMember(org, grant.owner).generation !== grant.ownerGeneration
      )
        throw new AccessError(403)
      if (op === 'withdraw' && grant.owner === actor.user) {
        grant.revoked = true
        return { receipt: await this.save(org, state, actor.user, op, grant.id) }
      }
      if (
        op !== 'read' ||
        actor.user !== grant.reader ||
        this.directory.enrolledMember(org, actor.user).generation !== grant.readerGeneration ||
        (actor.role !== 'admin' && !this.group.mapping?.auditors?.includes(actor.user))
      )
        throw new AccessError(403)
      const library = this.group.resources().library
      if (!library) throw new AccessError(503)
      if (!library.list(actor).some(row => row.owner === (grant.documentOwner??grant.owner) && row.id === grant.document))
        throw new AccessError(403)
      const source = library.read(actor, grant.documentOwner??grant.owner, grant.document, grant.revision)
      return { receipt: await this.save(org, state, actor.user, op, grant.id), value: source.text }
    })
  }
  /** Authenticate a company machine for redacted diagnostics only.
   * @param org Company owning the credential.
   * @param credential Presented service credential.
   * @param diagnostics Resolve the enabled providers' metadata.
   * @returns Redacted diagnostics after committing an access receipt.
   */
  machine<T>(org: string, credential: string, diagnostics: () => T): Promise<T> {
    return this.directory.serialize(async () => {
      if (this.group.resources().migration?.admits(org) === false) throw new AccessError(403)
      const match = /^svc_([0-9a-f-]{36})\.([0-9a-f]{64})$/u.exec(credential)
      const state = this.state(org),
        row = state.services.find(item => item.id === match?.[1])
      if (!row || !match?.[2] || !live(row) || !timingSafeEqual(Buffer.from(row.hash, 'hex'), digest(match[2])))
        throw new AccessError(401)
      const result = diagnostics()
      await this.save(org, state, row.id, 'diagnostics', org)
      return result
    })
  }
  /** Record a successful metadata export before the response is released.
   * @param token Current auditor or company administrator.
   * @param org Company being exported.
   * @param kind Audit records or authorization baseline.
   * @returns Export receipt identifier.
   */
  exportReceipt(
    token: string,
    org: string,
    kind: 'audit-export' | 'migration-export' = 'audit-export',
  ): Promise<string> {
    return this.directory.serialize(async () => {
      this.group.audit(token, org)
      return this.save(org, this.state(org), this.directory.self(token).user, kind, org)
    })
  }
}
