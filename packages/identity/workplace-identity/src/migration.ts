/** Frozen company authority and admission of reviewed employee enrollments during a cutover. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { AccessError, type Directory } from './access.ts'
import { accountName } from './enterprise-state.ts'
import type { GroupOffice } from './group.ts'
import type { WorkplaceModels } from './models.ts'

const auditRow = z
  .object({
    org: accountName,
    subject: accountName,
    actor: accountName,
    action: z.enum(['close', 'revoke', 'restore', 'demote', 'promote']),
    time: z.iso.datetime(),
  })
  .strict()
const snapshot = z
  .object({
    version: z.literal(1),
    org: accountName,
    rows: z.record(z.string(), z.string()),
    membership: z.array(auditRow),
    revoked: z.object({ services: z.array(z.uuidv4()), permits: z.array(z.uuidv4()) }).strict(),
  })
  .strict()
type Snapshot = z.infer<typeof snapshot>
const wave = z.object({
  baseline: z.string(),
  department: z.string().nullable(),
  members: z.array(z.object({ user: accountName, generation: z.int() })),
  by: accountName,
  at: z.iso.datetime(),
})
type Key = Branded<'WorkplaceMigrationCompany'>
/** Only explicitly admitted enrollments may enter a configured migration target. */
export const migrationDomain = defineDomain({
  name: 'workplace_migration',
  version: 1,
  layout: 'per-record',
  tables: { companies: domainTable<Key, z.infer<typeof wave>>(wave) },
})
function fingerprint(value: unknown): string {
  const encoded = JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )
  return createHash('sha256').update(encoded).digest('hex')
}

/** Company admission with a baseline supplied by the operator outside of the candidate server. */
export class Migration {
  private readonly checkpoints = new Map<string, string>()
  private constructor(
    private readonly db: Domain<typeof migrationDomain>,
    private readonly directory: Directory,
    private readonly group: GroupOffice,
    private readonly models: WorkplaceModels | undefined,
    private readonly reference: Map<string, Snapshot>,
    readonly controller: string | undefined,
  ) {
    for (const [org, base] of reference)
      this.checkpoints.set(org, fingerprint([group.mapping?.migration?.deployment, base]))
  }
  /** Load trusted source snapshots before accepting employee traffic.
   * @param db Persisted pilot and company admissions.
   * @param directory Live authorization.
   * @param group Company directory.
   * @param models Group model configuration.
   * @returns Migration reader and optional cutover gate.
   */
  static async open(
    db: Domain<typeof migrationDomain>,
    directory: Directory,
    group: GroupOffice,
    models?: WorkplaceModels,
  ): Promise<Migration> {
    const cfg = group.mapping?.migration,
      reference = new Map<string, Snapshot>()
    if (cfg) {
      if (!isAbsolute(cfg.baselineFile) || !group.mapping?.administrators.includes(cfg.controller))
        throw new Error('Migration requires an absolute baseline file and a headquarters administrator')
      const bytes = await readFile(cfg.baselineFile)
      if (createHash('sha256').update(bytes).digest('hex') !== cfg.baselineSha256)
        throw new Error('Migration baseline checksum mismatch')
      for (const row of z
        .array(snapshot)
        .min(1)
        .parse(JSON.parse(bytes.toString('utf8')))) {
        if (
          reference.has(row.org) ||
          row.membership.some(e => e.org !== row.org) ||
          !group.mapping.companies.some(c => c.org === row.org)
        )
          throw new Error('Invalid migration baseline company')
        reference.set(row.org, row)
      }
    }
    return new Migration(db, directory, group, models, reference, cfg?.controller)
  }
  private wave(org: string) {
    const active = this.db.table('companies').get(org as Key)
    return active && active.baseline === this.checkpoints.get(org) ? active : undefined
  }
  /** Return current activation state without reading employee or resource metadata.
   * @param org Company being restored.
   * @returns Active wave.
   */
  compareStage(org: string): 'closed' | 'pilot' | 'company' {
    const active = this.wave(org)
    return active ? (active.department === null ? 'company' : 'pilot') : 'closed'
  }
  /** Check admission in addition to normal membership and resource authorization.
   * @param org Employee company.
   * @param user Current employee identity, or undefined for a service credential.
   * @returns Whether the cutover allows the request.
   */
  admits(org: string, user?: string): boolean {
    if (!this.controller) return true
    if (
      user === this.controller &&
      org === this.group.mapping?.headquarters &&
      this.directory.enrolledMember(org, user).member.role === 'admin'
    )
      return true
    const active = this.wave(org)
    if (!active) return false
    if (!user) return active.department === null
    const allowed = active.members.find(row => row.user === user)
    return (
      !!allowed &&
      this.directory.enrolledMember(org, user).generation === allowed.generation &&
      (active.department === null || this.group.departmentOf(org, user) === active.department)
    )
  }
  /** Collect identities, resource versions, policy inputs and effective denials without exporting document bodies.
   * @param token Company administrator login.
   * @param org Explicit company.
   * @returns Comparable authority records plus membership history for deny-only replay.
   */
  capture(token: string, org: string): Snapshot {
    if (!this.directory.managesCompany(token, org)) throw new AccessError(403)
    if (!this.directory.localPasswords) throw new AccessError(409)
    const state = this.group.managed(token, org),
      resources = this.group.resources(),
      map = this.group.mapping
    const rows: Record<string, string> = {}
    const put = (key: string, value: unknown) => {
      rows[key] = fingerprint(value)
    }
    const identity=this.directory.enterprise()
    for(const asset of identity.assets??[]) if(asset.org===org) put('custody/'+asset.kind+'/'+asset.id,asset)
    for(const r of identity.departures??[]) if(r.org===org && (r.assets.length || r.jobs.length)) put('departure/'+r.id,r)
    const publications=this.group.resources().tenant?.digest(org)
    if(publications) put('company-portal',publications)
    put('policy', this.directory.rules(org))
    put('group-authority', [
      map?.headquarters,
      map?.administrators,
      map?.operators,
      map?.auditors,
      map?.delegations?.filter(r => r.org === org),
      map?.baseline,
      map?.connectorBindings?.filter(r => r.org === org),
    ])
    put('sharing', resources.library?.migrationDigest?.(org) ?? null)
    put('providers', [!!resources.library, !!resources.jobs, !!resources.reports, !!resources.governance])
    put('services-and-permits', resources.governance?.authority(token, org) ?? null)
    put(
      'model-ceiling',
      this.directory
        .enterprise()
        .ceilings?.find(r => r.org === org)
        ?.routes.toSorted() ?? null,
    )
    put('limits', this.directory.enterprise().limits.find(r => r.org === org)?.seats ?? null)
    put('skills', resources.library?.skills?.(org)?.sort() ?? null)
    put('desktop', resources.delivery?.managed(token, org).history ?? null)
    put('catalog', this.models?.migrationCatalog(org) ?? null)
    for (const item of state.departments) put('department/' + item.id, item)
    for (const item of state.releases) put('release/' + item.id, item)
    const ledger = this.directory.enterprise()
    for (const member of state.roster) {
      const user = member.user
      put('login/' + user, resources.loginDigest?.(user) ?? null)
      const active = member.status === 'active'
      put('employee/' + user, [
        member.role,
        member.status,
        this.directory.entitled(user),
        active ? this.directory.enrolledMember(org, user).generation : null,
        active ? (this.group.departmentOf(org, user) ?? null) : null,
      ])
      const person = ledger.people.find(row => row.user === user)
      put('profile/' + user, [person?.name, person?.department, person?.temporary, person?.credential, person?.created])
      put(
        'delegation/' + user,
        ledger.delegations.filter(d => d.user === user && d.org === org && Date.parse(d.expires) > Date.now()),
      )
      if (!active) continue
      for (const row of this.models?.decisions(this.directory, member) ?? [])
        put('model/' + user + '/' + row.id, row.reason)
      for (const row of this.group.listings(member)) put('assistant/' + user + '/' + row.id, [row.version, row.reason])
      for (const row of resources.library?.list(member) ?? [])
        put('document/' + user + '/' + row.owner + '/' + row.id, row.role ?? 'read')
      for (const row of map?.connectorBindings?.filter(r => r.org === org && r.user === user) ?? [])
        put(
          'connector/' + user + '/' + row.connector + '/' + row.action,
          resources.connectorRead?.(member, row.connector, row.action) ?? false,
        )
    }
    return {
      version: 1,
      org,
      rows: Object.fromEntries(Object.entries(rows).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      membership: this.group.audit(token, org).membership,
      revoked: resources.governance?.revocations(token, org) ?? { services: [], permits: [] },
    }
  }
  /** Compare the live candidate against the source company's frozen authorization.
   * @param token Company administrator.
   * @param org Selected company.
   * @returns Added, changed and missing keys and the last applied wave.
   */
  compare(
    token: string,
    org: string,
  ): {
    configured: boolean
    stage: 'closed' | 'pilot' | 'company'
    added: string[]
    removed: string[]
    changed: string[]
    historyMatches: boolean
  } {
    const current = this.capture(token, org),
      base = this.reference.get(org)
    const expected = base?.rows ?? {},
      actual = current.rows
    return {
      configured: !!base,
      stage: this.compareStage(org),
      added: Object.keys(actual).filter(k => !Object.hasOwn(expected, k)),
      removed: Object.keys(expected).filter(k => !Object.hasOwn(actual, k)),
      changed: Object.keys(expected).filter(k => Object.hasOwn(actual, k) && actual[k] !== expected[k]),
      historyMatches: !!base && fingerprint(current.membership) === fingerprint(base.membership),
    }
  }
  /** Recheck before activation or replay the trusted history's deny-only suffix.
   * @param token Migration controller login.
   * @param org Target company.
   * @param form Reviewed wave or recovery request.
   */
  async apply(token: string, org: string, form: URLSearchParams): Promise<void> {
    if (
      !this.controller ||
      this.directory.self(token).user !== this.controller ||
      !this.directory.managesCompany(token, org)
    )
      throw new AccessError(403)
    const base = this.reference.get(org),
      op = form.get('operation')
    if (!base) throw new AccessError(409)
    if (op === 'replay') {
      if (this.wave(org)) throw new AccessError(409)
      await this.directory.replayDenials(token, org, base.membership, () => this.compareStage(org) === 'closed')
      await this.group.resources().governance?.replay(token, org, base.revoked)
      return
    }
    await this.directory.serialize(async () => {
      const controller = this.controller
      if (!controller || this.directory.self(token).user !== controller || !this.directory.managesCompany(token, org))
        throw new AccessError(403)
      const disconnectExcluded = () => {
        for (const member of this.directory.subjects())
          if (member.org === org && member.status === 'active' && !this.admits(org, member.user))
            this.directory.invalidate(member.user)
      }
      if (op === 'pause') {
        await this.db.table('companies').delete(org as Key)
        disconnectExcluded()
        return
      }
      const diff = this.compare(token, org)
      if (
        diff.added.length ||
        diff.changed.length ||
        diff.removed.length ||
        !diff.historyMatches ||
        (op !== 'pilot' && op !== 'company')
      )
        throw new AccessError(409)
      const department = op === 'pilot' ? form.get('department') : null
      if (op === 'pilot' && !this.group.hierarchy(org).departments.some(d => d.id === department))
        throw new AccessError(400)
      if (op === 'company' && diff.stage !== 'pilot') throw new AccessError(409)
      const members = this.directory
        .roster(token, org)
        .filter(
          m => m.status === 'active' && (department === null || this.group.departmentOf(org, m.user) === department),
        )
        .map(m => ({ user: m.user, generation: this.directory.enrolledMember(org, m.user).generation }))
      if (!members.length) throw new AccessError(409)
      const baseline = this.checkpoints.get(org)
      if (baseline === undefined) throw new AccessError(409)
      await this.db.table('companies').put(org as Key, {
        baseline,
        department,
        members,
        by: controller,
        at: new Date().toISOString(),
      })
      disconnectExcluded()
    })
  }
}
