import type { WorkplaceResources } from './resources.ts'
/** Group directory, department assignments and reviewed distribution of internal document assistants. */
import { partnerApplication, type TenantCatalog } from './tenant-catalog.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { WorkplaceIntegrations } from './integrations.ts'
import { z } from 'zod'
import { CompanyRoles } from './roles.ts'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import type { Departures } from './departures.ts'
import type { Governance } from './governance.ts'
import type { Migration } from './migration.ts'
import { deliverySettings, type DesktopDelivery } from './delivery.ts'
import type { GroupUsageReports } from './usage-query.ts'
import type { WorkerEntry, Reconciliation } from './reconciliation.ts'
import { policyRules } from './policy.ts'
import { AccessError, type Directory } from './access.ts'
import { departmentBranch, indexDepartments } from './departments.ts'

const subject = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/u)
const title = z.string().trim().min(1).max(120)
const department = z.object({ id: z.uuidv4(), name: title, parentId: z.uuidv4().optional(), leader: subject.optional() })
const parentInput = z.union([z.uuidv4(), z.literal('')])
const assignment = z.object({
  user: subject,
  department: z.union([z.uuidv4(), z.literal('')]),
  generation: z.int().nonnegative(),
})
const dependencies = z.object({
  model: title.optional(),
  skill: z.string().min(1).max(240).optional(),
  connector: subject.optional(),
  connectorAction: subject.optional(),
  descendants: z.literal('yes').optional(),
})
const distribution = z.object({
  id: z.uuidv4(),
  department: z.uuidv4(),
  title,
  version: title,
  owner: subject,
  document: z.uuidv4(),
  sourceRevision: z.int().nonnegative(),
  requestedBy: subject,
  status: z.enum(['pending', 'live', 'withdrawn']),
  reviewer: subject.optional(),
  rollbackOf: z.uuidv4().optional(),
  audience: z.string().optional(),
  ...dependencies.shape,
})
const event = z.object({
  at: z.iso.datetime(),
  actor: subject,
  action: z.enum([
    'department',
    'delete-department',
    'move-department',
    'edit-department',
    'assign',
    'submit',
    'approve',
    'withdraw',
    'rollback',
  ]),
  target: z.string(),
  requestId: z.uuidv4().optional(),
  fingerprint: z.string().length(64).optional(),
})
const companyState = z.object({
  revision: z.int().nonnegative(),
  departments: z
    .array(department)
    .refine(rows => indexDepartments(rows).byId.size === rows.length, 'Invalid company department hierarchy'),
  assignments: z.array(assignment),
  releases: z.array(distribution),
  history: z.array(event),
})
type Company = z.infer<typeof companyState>
/** Active membership derived from the current workplace login. */
export type WorkplaceConsoleMember = ReturnType<Directory['self']>
type Org = Branded<'WorkplaceOrganizationId'>

/** Operator-owned mapping of existing, isolated company directories to a single group. */
export const groupMapping = z
  .object({
    migration: z
      .object({
        deployment: z.uuidv4(),
        controller: subject,
        baselineSha256: z.string().regex(/^[0-9a-f]{64}$/u),
        baselineFile: z.string().min(1),
      })
      .strict()
      .optional(),
    governance: z.boolean().optional(),
    partnerApplications: z.array(partnerApplication).optional(),
    delivery: deliverySettings.optional(),
    connectorBindings: z
      .array(
        z
          .object({
            org: subject,
            user: subject,
            generation: z.int().nonnegative(),
            connector: subject,
            action: subject,
            account: title,
          })
          .strict(),
      )
      .optional(),
    auditors: z.array(subject).optional(),
    operators: z.array(subject).optional(),
    baseline: policyRules.optional(),
    name: title,
    headquarters: subject,
    administrators: z.array(subject).min(1),
    delegations: z.array(z.object({ user: subject, org: subject, expires: z.iso.datetime() }).strict()).optional(),
    companies: z.array(z.object({ org: subject, name: title }).strict()).min(1),
  })
  .strict()
  .refine(
    value =>
      value.companies.some(company => company.org === value.headquarters) &&
      new Set(value.companies.map(company => company.org)).size === value.companies.length &&
      new Set(value.administrators).size === value.administrators.length &&
      (value.partnerApplications ?? []).every(app => value.companies.some(c => c.org === app.org)) &&
      new Set((value.partnerApplications ?? []).map(app => JSON.stringify([app.org, app.id]))).size ===
        (value.partnerApplications ?? []).length &&
      (value.delegations ?? []).every(row => value.companies.some(company => company.org === row.org)),
    'Invalid group directory mapping',
  )

/** Company revisions keep directory, assistant decisions and their audit records in the same commit. */
export const groupDomain = defineDomain({
  name: 'workplace_group_console',
  version: 6,
  compatibleVersions: [1, 2, 3, 4, 5],
  layout: 'per-record',
  tables: { companies: domainTable<Org, Company>(companyState) },
})

/** Validated commands submitted against a reviewed company revision. */
export const groupCommand = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('department'),
    name: title,
    parentId: parentInput.optional(),
    requestId: z.uuidv4().optional(),
  }),
  z.object({ action: z.literal('delete-department'), id: z.uuidv4(), requestId: z.uuidv4().optional() }),
  z.object({ action: z.literal('move-department'), id: z.uuidv4(), parentId: parentInput }),
  z.object({ action: z.literal('edit-department'), id: z.uuidv4(), name: title, parentId: parentInput, leader: z.union([subject, z.literal('')]), requestId: z.uuidv4() }),
  z.object({ action: z.literal('assign'), user: subject, department: z.union([z.uuidv4(), z.literal('')]), requestId: z.uuidv4().optional() }),
  z.object({
    action: z.literal('submit'),
    ...dependencies.shape,
    preview: z.string().length(64).optional(),
    requestId: z.uuidv4().optional(),
    title,
    version: title,
    department: z.uuidv4(),
    owner: subject,
    document: z.uuidv4(),
  }),
  z.object({
    action: z.enum(['approve', 'withdraw', 'rollback']),
    id: z.uuidv4(),
    preview: z.string().length(64).optional(),
  }),
])

/** A rejected department change leaves the company directory and its revision unchanged. */
export class DepartmentChangeError extends AccessError {
  constructor(readonly reason: 'children' | 'members' | 'references' | 'duplicate' | 'depth' | 'missing') {
    super(reason === 'depth' || reason === 'missing' ? 400 : 409)
  }
}

/** Readable version of an accepted workplace source. */
export interface OfficeSource {
  name: string
  revision: number
  text: string
}

/** Organization totals from the authenticated job ledger. */
export interface CompanyUsage {
  queued: number
  running: number
  total: number
  remaining: number | null
  used: number | null
}

/** The team library retains document authorization for console and Agent reads. */
export interface GroupDocumentLibrary {
  /** Fingerprint company document revisions and pending or active sharing permissions for a migration.
   * @param org Authorized company.
   * @returns Stable SHA-256 of the sharing ledger and reviewed versions.
   */
  migrationDigest?(org: string): string
  /** List exact published skill versions available to the company.
   * @param org Company.
   * @returns Published skill references.
   */
  skills?(org: string): string[]
  /** List sources accessible to the active member.
   * @param actor Active workplace member.
   * @returns Resource identifiers and visible document names.
   */
  list(actor: WorkplaceConsoleMember): { id: string; name: string; owner: string; role?: string }[]
  /** Read an authorized accepted revision.
   * @param actor Active workplace member.
   * @param owner Document owner in the member's company.
   * @param id Source document identifier.
   * @param revision Reviewed revision, or the latest accepted revision on submission.
   * @returns Accepted document name, revision and text.
   */
  read(actor: WorkplaceConsoleMember, owner: string, id: string, revision?: number): OfficeSource
}

/** The execution provider projects counts for a company within the caller's authorized scope. */
export interface GroupJobLedger {
  /** Read the source ledger entries for a company.
   * @param org Authorized company.
   * @returns Redacted worker entries.
   */
  entries?(org: string): WorkerEntry[]
  /** Read current task and metering totals.
   * @param org Authorized company.
   * @returns State counts, occupied internal units and the remaining allowance.
   */
  usage(org: string): CompanyUsage
}

/** Optional registered providers used by the group console. */
export interface OfficeResources {
  companyResources?: WorkplaceResources | undefined
  integrations?: WorkplaceIntegrations | undefined
  /** Resolve an opaque fingerprint of the provisioned local login credential.
   * @param user Employee account.
   * @returns Credential fingerprint or null for an unprovisioned login.
   */
  loginDigest?(user: string): string | null
  tenant?: TenantCatalog | undefined
  departures?: Departures | undefined
  governance?: Governance | undefined
  migration?: Migration | undefined
  delivery?: DesktopDelivery | undefined
  reports?: GroupUsageReports | undefined
  reconciliation?: Reconciliation | undefined
  models?(member: WorkplaceConsoleMember): readonly { id: string; reason: string }[]
  withConnectorRead?<T>(work: () => Promise<T>): Promise<T>
  connectorRead?(member: WorkplaceConsoleMember, id: string, action: string): boolean
  readAction?(
    member: WorkplaceConsoleMember,
    id: string,
    action: string,
    input: unknown,
    current: () => boolean,
  ): Promise<unknown>
  library: GroupDocumentLibrary | undefined
  jobs: GroupJobLedger | undefined
}

const empty = (): Company => ({ revision: 0, departments: [], assignments: [], releases: [], history: [] })

/** Resolves company authority from the signed-in account on every read and queued change. */
export class GroupOffice {
  private tail = Promise.resolve()
  constructor(
    private readonly db: { table(name: 'companies'): KvTable<Org, Company> },
    private readonly directory: Directory,
    readonly mapping: z.infer<typeof groupMapping> | undefined,
    readonly resources: () => OfficeResources,
  ) {}

  /** List company scopes explicitly delegated to this login.
   * @param token Live workplace login.
   * @returns Authorized company IDs and display names.
   */
  companies(token: string): { org: string; name: string }[] {
    const actor = this.directory.self(token),
      map = this.mapping
    const scope =
      map?.companies.filter(
        company => this.directory.managesCompany(token, company.org) || actor.org === company.org,
      ) ?? []
    const companies = scope.some(item => item.org === actor.org)
      ? scope.map(item => ({ ...item }))
      : [{ org: actor.org, name: actor.org }, ...scope]
    const tenant = this.resources().tenant
    return companies.map(c => ({ ...c, name: tenant?.preferences(c.org).name || c.name }))
  }

  private state(org: string): Company {
    return this.db.table('companies').get(org as Org) ?? empty()
  }

  /** Read current company releases for ownership and handover checks.
   * @param org Company.
   * @returns Unwithdrawn release IDs, names and original requesters.
   */
  releaseOwners(org: string): { id: string; title: string; requestedBy: string }[] {
    return this.state(org)
      .releases.filter(r => r.status !== 'withdrawn')
      .map(({ id, title, requestedBy }) => ({ id, title, requestedBy }))
  }

  /** Withdraw one company assistant under its current custodial enrollment.
   * @param token Custodian's employee login.
   * @param id Assistant release.
   */
  async withdrawOwned(token: string, id: string): Promise<void> {
    await this.directory.serialize(async () => {
      const actor = this.directory.self(token),
        state = structuredClone(this.state(actor.org)),
        row = state.releases.find(r => r.id === id)
      if (
        !row ||
        row.status === 'withdrawn' ||
        !this.resources()
          .departures?.assets(actor.org, actor.user)
          .some(a => a.kind === 'assistant' && a.id === id)
      )
        throw new AccessError(403)
      row.status = 'withdrawn'
      state.revision++
      state.history.push({ at: new Date().toISOString(), actor: actor.user, action: 'withdraw', target: id })
      await this.db.table('companies').put(actor.org, state)
    })
  }

  /** Resolve current organizational scope for identity and entitlement checks.
   * @param org Company being checked.
   * @returns Department hierarchy and revision.
   */
  hierarchy(org: string): Pick<Company, 'revision' | 'departments'> {
    const { revision, departments } = this.state(org)
    return { revision, departments: structuredClone(departments) }
  }

  /** Resolve the primary department for this enrollment.
   * @param org Company.
   * @param user Active member.
   * @returns Department identifier, if assigned.
   */
  departmentOf(org: string, user: string): string | undefined {
    const { generation } = this.directory.enrolledMember(org, user)
    const override = this.directory.enterprise().people.find(p => p.user === user)?.primary
    if (override?.generation === generation) return override.department || undefined
    const row = this.state(org).assignments.find(slot => slot.user === user && slot.generation === generation)
    if (row) return row.department || undefined
    return generation === 0 ? this.directory.initialDepartment(user) : undefined
  }

  private assignPrimary(ledger: ReturnType<Directory['enterprise']>, org: string, user: string, department: string): void {
    let profile = ledger.people.find(p => p.user === user)
    if (!profile) { profile = { user }; ledger.people.push(profile) }
    profile.primary = { department, generation: this.directory.enrolledMember(org, user).generation }
    ledger.revision++
  }

  /** Resolve all current department identities, with the primary department first.
   * @param org Company.
   * @param user Active member.
   * @returns Existing, deduplicated department identifiers for this enrollment.
   */
  departmentsOf(org: string, user: string): string[] {
    const { generation } = this.directory.enrolledMember(org, user)
    const primary = this.departmentOf(org, user)
    const profile = this.directory.enterprise().people.find(p => p.user === user)
    const additional = generation === (profile?.departmentGeneration ?? 0) ? profile?.otherDepartments ?? [] : []
    const existing = new Set(this.state(org).departments.map(d => d.id))
    return [...new Set([...(primary ? [primary] : []), ...additional])].filter(id => existing.has(id))
  }

  /** Read company directory decisions without granting management or document access.
   * @param token Auditor or administrator login.
   * @param org Authorized company.
   * @returns Audit metadata from the distribution ledger and identity journal.
   */
  audit(
    token: string,
    org: string,
  ): ReturnType<Directory['auditRecords']> & {
    revision: number
    directory: Company['history']
    access: Omit<ReturnType<Directory['enterprise']>['changes'][number], 'imported'>[]
  } {
    const records = this.directory.auditRecords(token, org)
    const state = this.state(org)
    const access = this.directory
      .enterprise()
      .changes.filter(row => row.org === org)
      .map(({ imported: _privateReceipt, ...entry }) => entry)
    return { ...records, revision: state.revision, directory: state.history, access }
  }

  /** Read the directory and distribution ledger for a company the administrator manages.
   * @param token Current administrator.
   * @param org Explicit target company.
   * @returns The current revision, decisions and live roster.
   */
  managed(token: string, org: string): Company & { roster: ReturnType<Directory['roster']> } {
    if (this.directory.self(token).role !== 'admin' || !this.companies(token).some(company => company.org === org))
      throw new AccessError(403)
    const state = this.state(org)
    const roster = this.directory.roster(token, org)
    return {
      ...state,
      roster,
      assignments: roster.flatMap((row) => {
        if (row.status !== 'active') return []
        const department = this.departmentOf(org, row.user)
        return department
          ? [{ user: row.user, department, generation: this.directory.enrolledMember(org, row.user).generation }]
          : []
      }),
    }
  }

  /** Read only department and member records covered by current role grants.
   * @param token Current company login.
   * @param org Selected company.
   * @returns Directory revision, visible departments, roster and assignments without publication records.
   */
  directoryView(token: string, org: string): Pick<Company, 'revision' | 'departments' | 'history'> & {
    roster: ReturnType<Directory['subjects']>
    assignments: Pick<Company['assignments'][number], 'user' | 'department'>[]
  } {
    const roles = new CompanyRoles(this.directory, this)
    if (!roles.allows(token, org, 'members.read') && !roles.allows(token, org, 'departments.read')) throw new AccessError(403)
    const state = this.state(org)
    const roster = this.directory.subjects().filter(m => m.org === org &&
      (roles.allows(token, org, 'members.read', { user: m.user }) || (m.status === 'active' && roles.allows(token, org, 'departments.write'))))
    const visible = state.departments.filter(d => roles.allows(token, org, 'departments.read', { department: d.id }) || roles.allows(token, org, 'members.read', { department: d.id }))
    const departments = visible.map(d => d.parentId && !visible.some(p => p.id === d.parentId) ? { id: d.id, name: d.name } : d)
    const assignments = roster.flatMap((m) => { const department = m.status === 'active' ? this.departmentOf(org, m.user) : undefined; return department ? [{ user: m.user, department }] : [] })
    const actor = this.directory.self(token)
    const history = state.history.filter(row => row.actor === actor.user && ['department', 'delete-department', 'move-department', 'edit-department', 'assign'].includes(row.action))
    return { revision: state.revision, departments, roster, assignments, history }
  }

  /** Resolve the pilot audience and bind confirmation to its active enrollments.
   * @param token Administrator login.
   * @param org Authorized company.
   * @param departmentId Target department.
   * @returns Direct and additional members and a confirmation fingerprint.
   */
  pilot(
    token: string,
    org: string,
    departmentId: string,
  ): { direct: number; additional: number; audience: string; preview: string } {
    const state = this.managed(token, org)
    if (!state.departments.some(row => row.id === departmentId)) throw new AccessError(400)
    const branch = departmentBranch(indexDepartments(state.departments), departmentId)
    const audience = state.roster.filter(m => m.status === 'active').map(m => ({ user: m.user, departments: this.departmentsOf(org, m.user).filter(id => branch.has(id)).sort() })).filter(m => m.departments.length).sort((a, b) => a.user.localeCompare(b.user))
    const direct = audience.filter(row => row.departments.includes(departmentId)).length
    return {
      direct,
      additional: audience.length - direct,
      audience: createHash('sha256').update(JSON.stringify(audience)).digest('hex'),
      preview: createHash('sha256')
        .update(JSON.stringify([org, departmentId, state.revision, audience]))
        .digest('hex'),
    }
  }

  private reason(
    actor: WorkplaceConsoleMember,
    row: z.infer<typeof distribution>,
  ): 'available' | 'model' | 'skill' | 'connector' | 'source' {
    const resources = this.resources()
    if (!resources.library?.list(actor).some(source => source.owner === row.owner && source.id === row.document))
      return 'source'
    if (row.model && !resources.models?.(actor).some(model => model.id === row.model && model.reason === 'available'))
      return 'model'
    if (row.skill && !resources.library.skills?.(actor.org).includes(row.skill)) return 'skill'
    const allowed = this.directory.rules(actor.org).connectors
    if (
      row.connector &&
      ((allowed !== null && !allowed.includes(row.connector)) ||
        !resources.connectorRead?.(actor, row.connector, row.connectorAction ?? 'read'))
    )
      return 'connector'
    return 'available'
  }

  /** Read pilot listings and denial reasons without exposing private source metadata.
   * @param actor Current company member.
   * @returns Discoverable releases and current execution eligibility.
   */
  listings(actor: WorkplaceConsoleMember): (Pick<
    z.infer<typeof distribution>,
    'id' | 'title' | 'version' | 'model' | 'connector' | 'connectorAction'
  > & {
    reason: ReturnType<GroupOffice['reason']>
  })[] {
    const state = this.state(actor.org),
      departments = this.departmentsOf(actor.org, actor.user)
    if (!departments.length || this.resources().tenant?.preferences(actor.org).assistants === false) return []
    const tree = indexDepartments(state.departments)
    return state.releases
      .filter(
        row =>
          row.status === 'live' &&
          (departments.some(dept => row.department === dept || (row.descendants && departmentBranch(tree, row.department).has(dept)))),
      )
      .map(row => ({
        id: row.id,
        title: row.title,
        version: row.version,
        model: row.model,
        connector: row.connector,
        connectorAction: row.connectorAction,
        reason: this.reason(actor, row),
      }))
  }

  /** Apply a reviewed change and its audit entry in one serialized company write.
   * @param token Administrator login.
   * @param org Company whose revision was reviewed.
   * @param revision Expected revision.
   * @param cmd Parsed administrative change.
   * @returns Identifier of the changed record, including a previously committed request on retry.
   */
  change(token: string, org: string, revision: number, cmd: z.infer<typeof groupCommand>): Promise<{ id: string }> {
    const write = this.directory.serialize(async () => {
      const { user } = this.directory.self(token)
      const directoryAction = ['department', 'delete-department', 'move-department', 'edit-department', 'assign'].includes(cmd.action)
      const roles = new CompanyRoles(this.directory, this)
      const delegated = !this.directory.managesCompany(token, org)
      if (delegated && (!directoryAction || !roles.allows(token, org, 'departments.write'))) throw new AccessError(403)
      const reviewed = delegated ? { ...this.state(org), assignments: this.directory.subjects().filter(m => m.org === org && m.status === 'active').flatMap((m) => { const department = this.departmentOf(org, m.user); return department ? [{ user: m.user, department }] : [] }) } : this.managed(token, org)
      const requestId = 'requestId' in cmd ? cmd.requestId : undefined
      const fingerprint = requestId ? createHash('sha256').update(JSON.stringify(cmd)).digest('hex') : undefined
      if (requestId) {
        const previous = reviewed.history.find(row => row.requestId === requestId)
        if (previous) {
          if (previous.actor !== user || previous.fingerprint !== fingerprint) throw new AccessError(409)
          const ledger = this.directory.enterprise()
          if (cmd.action === 'assign') this.assignPrimary(ledger, org, cmd.user, cmd.department)
          await this.directory.saveEnterprise(ledger)
          return { id: previous.target }
        }
      }
      if (cmd.action === 'submit' && cmd.requestId) {
        const prior = reviewed.releases.find(row => row.id === cmd.requestId)
        if (prior) {
          if (
            prior.requestedBy === user &&
            prior.department === cmd.department &&
            prior.title === cmd.title &&
            prior.version === cmd.version &&
            prior.owner === cmd.owner &&
            prior.document === cmd.document &&
            prior.model === cmd.model &&
            prior.skill === cmd.skill &&
            prior.connectorAction === cmd.connectorAction &&
            prior.connector === cmd.connector &&
            prior.descendants === cmd.descendants
          )
            return { id: prior.id }
          throw new AccessError(409)
        }
      }
      if (reviewed.revision !== revision) throw new AccessError(409)
      const next = structuredClone(this.state(org))
      let target: string
      switch (cmd.action) {
        case 'department':
        case 'move-department':
        case 'edit-department': {
          const parentId = cmd.parentId || undefined
          if (parentId && !next.departments.some(row => row.id === parentId)) throw new AccessError(400)
          let item: z.infer<typeof department>
          if (cmd.action !== 'department') {
            const existing = next.departments.find(row => row.id === cmd.id)
            if (!existing || (parentId && departmentBranch(indexDepartments(next.departments), cmd.id).has(parentId)))
              throw new AccessError(400)
            if (cmd.action === 'move-department' && existing.parentId === parentId) return { id: existing.id }
            item = existing
            if (cmd.action === 'edit-department') {
              if (cmd.leader) this.directory.enrolledMember(org, cmd.leader)
              item.name = cmd.name
              if (cmd.leader) item.leader = cmd.leader
              else delete item.leader
            }
          } else {
            item = { id: randomUUID(), name: cmd.name }
          }
          if (next.departments.some(row => row.id !== item.id && row.parentId === parentId && row.name === item.name))
            throw new DepartmentChangeError('duplicate')
          if (parentId) item.parentId = parentId
          else delete item.parentId
          if (cmd.action === 'department') next.departments.push(item)
          if ([...indexDepartments(next.departments).byId.values()].some(row => row.depth >= 10))
            throw new DepartmentChangeError('depth')
          target = item.id
          break
        }
        case 'delete-department': {
          if (!next.departments.some(row => row.id === cmd.id)) throw new DepartmentChangeError('missing')
          if (next.departments.some(row => row.parentId === cmd.id)) throw new DepartmentChangeError('children')
          if (reviewed.assignments.some(row => row.department === cmd.id) || this.directory.subjects().some(m => m.org === org && m.status === 'active' && this.departmentsOf(org, m.user).includes(cmd.id))) throw new DepartmentChangeError('members')
          if (
            next.releases.some(row => row.department === cmd.id && row.status !== 'withdrawn') ||
            this.directory.enterprise().visibility?.some(r => r.org === org &&
              [r.targets, r.allowed, r.exempt].some(s => s.departments.includes(cmd.id))) ||
            this.directory.enterprise().seats?.some(s => s.org === org && s.policies.some(p => p.department === cmd.id)) ||
            this.resources().tenant?.referencesDepartment(org, cmd.id) ||
            this.resources().companyResources?.referencesDepartment(org, cmd.id) ||
            this.resources().delivery?.referencesDepartment(org, cmd.id) ||
            this.directory.enterprise().roles?.bindings.some(b => b.org === org && b.scope.kind === 'departments' && b.scope.departments.includes(cmd.id)) ||
            this.directory
              .enterprise()
              .delegations.some(
                row => row.org === org && row.department === cmd.id && Date.parse(row.expires) > Date.now(),
              )
          )
            throw new DepartmentChangeError('references')
          next.departments = next.departments.filter(row => row.id !== cmd.id)
          next.assignments = next.assignments.filter(row => row.department !== cmd.id)
          target = cmd.id
          break
        }
        case 'assign': {
          const { generation } = this.directory.enrolledMember(org, cmd.user)
          if (cmd.department && !next.departments.some(row => row.id === cmd.department)) throw new AccessError(400)
          next.assignments = next.assignments.filter(row => row.user !== cmd.user)
          if (cmd.department || this.directory.initialDepartment(cmd.user))
            next.assignments.push({ user: cmd.user, department: cmd.department, generation })
          target = cmd.user
          break
        }
        case 'submit': {
          if (!next.departments.some(row => row.id === cmd.department)) throw new AccessError(400)
          // A submission references only a source the applicant can currently read in its own company.
          const actor = this.directory.self(token),
            library = this.resources().library
          if (!library) throw new AccessError(503)
          if (
            actor.org !== org ||
            !library.list(actor).some(row => row.owner === cmd.owner && row.id === cmd.document)
          )
            throw new AccessError(403)
          if (cmd.connectorAction && !cmd.connector) throw new AccessError(400)
          if (cmd.descendants && this.pilot(token, org, cmd.department).preview !== cmd.preview)
            throw new AccessError(409)
          if (
            cmd.model &&
            !this.resources()
              .models?.(actor)
              .some(model => model.id === cmd.model)
          )
            throw new AccessError(400)
          if (cmd.skill && !library.skills?.(org).includes(cmd.skill)) throw new AccessError(400)
          const sourceRevision = library.read(actor, cmd.owner, cmd.document).revision
          if (
            next.releases.some(
              row =>
                row.department === cmd.department &&
                row.title === cmd.title &&
                row.version === cmd.version &&
                row.status !== 'withdrawn',
            )
          )
            throw new AccessError(409)
          target = cmd.requestId ?? randomUUID()
          next.releases.push({
            id: target,
            title: cmd.title,
            version: cmd.version,
            department: cmd.department,
            owner: cmd.owner,
            document: cmd.document,
            sourceRevision,
            ...dependencies.parse(cmd),
            ...(cmd.descendants ? { audience: this.pilot(token, org, cmd.department).audience } : {}),
            requestedBy: user,
            status: 'pending',
          })
          break
        }
        case 'rollback': {
          const prior = next.releases.find(item => item.id === cmd.id && item.status === 'withdrawn' && item.reviewer)
          if (!prior || next.releases.some(item => item.rollbackOf === prior.id && item.status === 'pending'))
            throw new AccessError(409)
          const actor = this.directory.self(token)
          if (
            actor.org !== org ||
            !this.resources()
              .library?.list(actor)
              .some(source => source.id === prior.document && source.owner === prior.owner)
          )
            throw new AccessError(403)
          this.resources().library?.read(actor, prior.owner, prior.document, prior.sourceRevision)
          if (prior.descendants && this.pilot(token, org, prior.department).preview !== cmd.preview)
            throw new AccessError(409)
          target = randomUUID()
          next.releases.push({
            ...prior,
            id: target,
            requestedBy: user,
            reviewer: undefined,
            status: 'pending',
            rollbackOf: prior.id,
            ...(prior.descendants ? { audience: this.pilot(token, org, prior.department).audience } : {}),
          })
          break
        }
        case 'approve':
        case 'withdraw': {
          const row = next.releases.find(item => item.id === cmd.id)
          if (!row || row.status === 'withdrawn' || (cmd.action === 'approve' && row.status !== 'pending'))
            throw new AccessError(409)
          const custodian = this.directory.custody(org, 'assistant', row.requestedBy, row.id)
          if (cmd.action === 'approve' && (row.requestedBy === user || custodian?.custodian === user))
            throw new AccessError(403)
          if (cmd.action === 'approve') {
            if (row.descendants && this.pilot(token, org, row.department).audience !== row.audience)
              throw new AccessError(409)
            const enrolled = this.directory.enrolledMember(org, custodian?.custodian ?? row.requestedBy)
            if (custodian && enrolled.generation !== custodian.generation) throw new AccessError(403)
            const applicant = enrolled.member
            const library = this.resources().library
            if (!library?.list(applicant).some(source => source.owner === row.owner && source.id === row.document))
              throw new AccessError(403)
            library.read(applicant, row.owner, row.document, row.sourceRevision)
            if (row.skill && !library.skills?.(org).includes(row.skill)) throw new AccessError(409)
            for (const prior of next.releases)
              if (prior.title === row.title && prior.department === row.department && prior.status === 'live')
                prior.status = 'withdrawn'
            row.reviewer = user
          }
          row.status = cmd.action === 'approve' ? 'live' : 'withdrawn'
          target = row.id
          break
        }
      }
      next.history.push({
        at: new Date().toISOString(),
        actor: user,
        action: cmd.action,
        target,
        ...(requestId ? { requestId, fingerprint } : {}),
      })
      next.revision++
      await this.db.table('companies').put(org as Org, next)
      const ledger = this.directory.enterprise()
      if (cmd.action === 'assign') this.assignPrimary(ledger, org, cmd.user, cmd.department)
      await this.directory.saveEnterprise(ledger)
      return { id: target }
    })
    this.tail = write
      .then(() => undefined)
      .catch((_error: unknown) => {
        /* The requester receives the failure. */
      })
    return write
  }

  /** Count independent discover, source and run decisions without returning private documents.
   * @param token Administrator login.
   * @param org Company under review.
   * @param id Release to preview.
   * @returns Live audience counts.
   */
  impact(token: string, org: string, id: string): { discover: number; read: number; run: number } {
    const state = this.managed(token, org),
      row = state.releases.find(release => release.id === id)
    if (!row) throw new AccessError(400)
    const scope = row.descendants
      ? departmentBranch(indexDepartments(state.departments), row.department)
      : new Set([row.department])
    const result = { discover: 0, read: 0, run: 0 }
    for (const slot of state.roster.filter(m => m.status === 'active' && this.departmentsOf(org, m.user).some(id => scope.has(id)))) {
      const member = this.directory.enrolledMember(org, slot.user).member,
        reason = this.reason(member, row)
      result.discover++
      if (reason !== 'source') result.read++
      if (reason === 'available') result.run++
    }
    return result
  }

  /** Check the release and its pinned model for an attributed inference request.
   * @param actor Current member.
   * @param id Release identifier.
   * @param model Selected model.
   * @returns Whether the employee can run this release with the selected model.
   */
  acceptsModel(actor: WorkplaceConsoleMember, id: string, model: string): boolean {
    return (
      this.available(actor).some(row => row.id === id) &&
      this.state(actor.org).releases.some(row => row.id === id && row.model === model)
    )
  }

  /** List live releases for the current department and enrollment generation.
   * @param actor Current member resolved by the browser or Agent session authority.
   * @returns Released assistants with current source permissions.
   */
  available(actor: WorkplaceConsoleMember): Pick<z.infer<typeof distribution>, 'id' | 'title' | 'version'>[] {
    return this.listings(actor)
      .filter(row => row.reason === 'available')
      .map(({ id, title, version }) => ({ id, title, version }))
  }

  /** Read a current approved source with both department and underlying document authorization.
   * @param actor Current member resolved by the browser or Agent session authority.
   * @param id Exact distribution ID.
   * @returns Current accepted document text and source revision.
   */
  source(actor: WorkplaceConsoleMember, id: string): OfficeSource {
    if (!this.available(actor).some(row => row.id === id)) throw new AccessError(403)
    const row = this.state(actor.org).releases.find(item => item.id === id)
    if (!row) throw new AccessError(403)
    const library = this.resources().library
    if (!library) throw new AccessError(503)
    return library.read(actor, row.owner, row.document, row.sourceRevision)
  }

  /** Drain admitted writes before closing the storage domain. */
  async drain(): Promise<void> {
    await this.tail
  }
}
