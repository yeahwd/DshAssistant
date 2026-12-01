import assert from 'node:assert/strict'
/** Company administration for private accounts, department delegations and employee eligibility. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AccessError, hashPassword, type Directory } from './access.ts'
import { departmentBranch, indexDepartments } from './departments.ts'
import {
  accountName,
  displayName,
  duties,
  type EnterpriseState,
  type CompanyAsset,
  importResult,
} from './enterprise-state.ts'
import type { WorkplaceModels } from './models.ts'
import type { GroupOffice } from './group.ts'
import { memberSubmission, memberAliases, memberAlias, type MemberErrors } from './member-profile.ts'
import { CompanySeats } from './seats.ts'
import { CompanyRoles } from './roles.ts'

const commands = z.discriminatedUnion('operation', [
  z.object({
    operation: z.literal('import'),
    rows: z.string().min(1),
    department: z.union([z.literal(''), z.uuidv4()]),
  }),
  z.object({ operation: z.enum(['restore', 'promote', 'demote']), target: accountName }),
  z.object({
    operation: z.literal('revoke'),
    target: accountName,
    successor: z.union([accountName, z.literal('')]).optional(),
  }),
  z.object({ operation: z.literal('password'), target: accountName }),
  z.object({ operation: z.literal('eligibility'), target: accountName, decision: z.enum(['grant', 'revoke']) }),
  z.object({ operation: z.literal('limit'), seats: z.union([z.literal(''), z.string().regex(/^\d{1,9}$/u)]) }),
  z.object({
    operation: z.enum(['delegate', 'undelegate']),
    target: accountName,
    department: z.uuidv4(),
    duty: z.enum(['inspect', 'entitle']),
    descendants: z.enum(['on', 'off']).default('off'),
    expires: z.string().optional(),
  }),
])
type Duty = z.infer<typeof duties>
type ImportRow = z.infer<typeof importResult>
type Subject = ReturnType<Directory['self']>
type MemberProfile = Subject &
  Pick<EnterpriseState['people'][number], 'firstLogin' | 'lastLogin' | 'firstCall'> & {
    roles: EnterpriseState['delegations']
    name: string
    revision: number
    entitled: boolean
    department: string | undefined
    otherDepartments: string[]
    pendingActivation: boolean
    source: 'console' | 'provisioned'
    details: EnterpriseState['people'][number]['details']
  }
type AccessPreview = {
  cmd: z.infer<typeof commands>
  review: string
  rows: ImportRow[]
  current: boolean | undefined
  used: number
  limit: number | undefined
  departure?:
    | {
      sessions: number
      eligible: boolean
      delegations: number
      connectors: string[]
      assets: CompanyAsset[]
      successorGeneration?: number | undefined
    }
    | undefined
  modelImpact: ReturnType<WorkplaceModels['decisions']> | undefined
}
type CompanySettings = { limit: number | null; used: number; delegations: EnterpriseState['delegations'] }

/** Field failures from an uncommitted member creation or profile edit. */
export class MemberCreationError extends AccessError {
  constructor(
    readonly errors: MemberErrors,
    status: 400 | 409 = 400,
  ) {
    super(status)
  }
}

/** All writes share the directory writer with membership and department changes. */
export class EnterpriseOffice {
  constructor(
    private readonly directory: Directory,
    private readonly group: Pick<GroupOffice, 'hierarchy' | 'departmentOf'> &
      Partial<Pick<GroupOffice, 'mapping' | 'resources' | 'departmentsOf'>>,
    private readonly models?: WorkplaceModels,
  ) {}

  private allocations(): CompanySeats {
    const departmentsOf = this.group.departmentsOf?.bind(this.group)
    return new CompanySeats(this.directory, {
      hierarchy: org => this.group.hierarchy(org),
      departmentOf: (org, user) => this.group.departmentOf(org, user),
      departmentsOf: (org, user) => {
        if (departmentsOf) return departmentsOf(org, user)
        const primary = this.group.departmentOf(org, user)
        return primary ? [primary] : []
      },
    })
  }

  private scopes(token: string, org: string, duty: Duty) {
    const actor = this.directory.self(token)
    if (actor.org !== org) return []
    const { generation } = this.directory.enrolledMember(org, actor.user)
    return this.directory
      .enterprise()
      .delegations.filter(
        row =>
          row.org === org &&
          row.user === actor.user &&
          row.generation === generation &&
          Date.parse(row.expires) > Date.now() &&
          row.actions.includes(duty),
      )
  }

  /** Check an administrative action against the target's current department.
   * @param token Active administrator or department delegate.
   * @param org Target company.
   * @param duty Administrative action.
   * @param member Optional target. With no target, checks entry to the scoped page.
   * @returns Whether the server permits this operation.
   */
  allows(token: string, org: string, duty: Duty, member?: Subject): boolean {
    if (this.directory.managesCompany(token, org)) return !member || member.org === org
    const roles = new CompanyRoles(this.directory, this.group)
    if (roles.allows(token, org, duty === 'inspect' ? 'members.read' : 'seats.write', member ? { user: member.user } : undefined))
      return !member || (member.status === 'active' && (duty !== 'entitle' || member.role !== 'admin'))
    const scopes = this.scopes(token, org, duty)
    if (!member) return scopes.length > 0
    if (member.org !== org || member.status !== 'active' || (duty === 'entitle' && member.role === 'admin'))
      return false
    const dep = this.group.departmentOf(org, member.user)
    if (!dep) return false
    const tree = indexDepartments(this.group.hierarchy(org).departments)
    return scopes.some(
      row => row.department === dep || (row.descendants && departmentBranch(tree, row.department).has(dep)),
    )
  }

  /** Read the members within the current administrator's inspection scope.
   * @param token Current login.
   * @param org Company.
   * @returns Visible members and their redacted profiles.
   */
  members(token: string, org: string): MemberProfile[] {
    if (!this.allows(token, org, 'inspect')) throw new AccessError(403)
    const ledger = this.directory.enterprise()
    return this.directory
      .subjects()
      .filter(row => row.org === org && this.allows(token, org, 'inspect', row))
      .map((row) => {
        const profile = ledger.people.find(person => person.user === row.user)
        const generation = row.status === 'active' ? this.directory.enrolledMember(org, row.user).generation : -1
        const roles = ledger.delegations.filter(
          binding =>
            binding.org === org &&
            binding.user === row.user &&
            binding.generation === generation &&
            Date.parse(binding.expires) > Date.now(),
        )
        return {
          ...row,
          roles,
          name: profile?.name ?? row.user,
          revision: ledger.revision,
          entitled: this.directory.entitled(row.user),
          department: row.status === 'active' ? this.group.departmentOf(org, row.user) : undefined,
          otherDepartments: profile?.otherDepartments ?? [],
          firstLogin: profile?.firstLogin,
          lastLogin: profile?.lastLogin,
          firstCall: profile?.firstCall,
          pendingActivation: !!profile?.temporary || (!!profile?.created && !profile.credential),
          source: profile?.created ? 'console' : 'provisioned',
          details: profile?.details,
        }
      })
  }

  /** Read current company settings and scoped delegations for company management.
   * @param token Active company administrator.
   * @param org Target company.
   * @returns Company seat limit, allocation and role assignments.
   */
  settings(token: string, org: string): CompanySettings {
    if (!this.directory.managesCompany(token, org)) throw new AccessError(403)
    const data = this.directory.enterprise()
    return {
      limit: data.limits.find(row => row.org === org)?.seats ?? null,
      used: this.directory.subjects().filter(row => row.org === org && this.directory.entitled(row.user)).length,
      delegations: data.delegations.filter(row => row.org === org),
    }
  }

  /** Create one employee and its audit receipt in the serialized directory transaction.
   * @param token Current company administrator.
   * @param org Company receiving the employee.
   * @param form Identity, contact and employment fields with a stable request identifier.
   * @returns Immutable subject and audit receipt, including on an identical retry.
   */
  async createMember(token: string, org: string, form: URLSearchParams): Promise<{ user: string; id: string }> {
    return this.writeMember(token, org, form, false)
  }

  /** Edit a member profile, additional departments and optional seat choice while retaining identity and credentials.
   * @param token Current company administrator.
   * @param org Company containing the active member.
   * @param form Member fields, target, reviewed ledger revision and stable request identifier.
   * @returns Member and audit receipt. Stale edits and failed writes leave the existing profile intact.
   */
  async updateMember(token: string, org: string, form: URLSearchParams): Promise<{ user: string; id: string }> {
    return this.writeMember(token, org, form, true)
  }

  /** Import one workbook row using immutable user IDs and protected credentials.
   * @param token Current administrator.
   * @param org Company.
   * @param form Workbook profile fields and stable row request identifier.
   * @returns Member and durable row receipt.
   */
  async importMember(token: string, org: string, form: URLSearchParams): Promise<{ user: string; id: string }> {
    const ledger = this.directory.enterprise()
    const member = this.directory.subjects().find(m => m.org === org && (ledger.people.find(p => p.user === m.user)?.details?.userId ?? m.user) === form.get('userId'))
    const input = new URLSearchParams(form)
    if (member) { input.set('target', member.user); input.set('revision', String(ledger.revision)) }
    return this.writeMember(token, org, input, !!member, true)
  }

  /** Reconcile a verified directory-source row without matching existing members by a contact alias.
   * @param token Current company administrator.
   * @param org Source company.
   * @param form Validated mapped profile and stable operation identifier.
   * @param target Previously bound immutable member, absent for a new external subject.
   * @returns Durable member write receipt; duplicate unbound identifiers are rejected.
   */
  async synchronizeMember(token: string, org: string, form: URLSearchParams, target?: string): Promise<{ user: string; id: string }> {
    const input = new URLSearchParams(form)
    input.delete('password')
    if (target) { input.set('target', target); input.set('revision', String(this.directory.accessRevision)) }
    return this.writeMember(token, org, input, !!target, true)
  }

  private async writeMember(token: string, org: string, form: URLSearchParams, edit: boolean, imported = false) {
    const password = imported ? form.get('password') ?? '' : ''
    const credential = password ? await hashPassword(password) : undefined
    return this.directory.serialize(async () => {
      const roles = new CompanyRoles(this.directory, this.group)
      if (!this.directory.localPasswords || !roles.allows(token, org, 'members.write')) throw new AccessError(403)
      const schema = edit ? memberSubmission.safeExtend({ department: z.union([z.uuidv4(), z.literal('')]) }) : memberSubmission
      const parsed = schema.safeParse(Object.fromEntries(form))
      if (!parsed.success) {
        const errors: MemberErrors = {}
        for (const issue of parsed.error.issues) {
          const field = issue.path[0]
          if (typeof field === 'string' && field in memberSubmission.shape)
            errors[field as keyof MemberErrors] =
              issue.message === 'identity-required' ? 'identity-required' : 'invalid'
        }
        throw new MemberCreationError(errors)
      }
      const { name, department, otherDepartments, seat, requestId, ...details } = parsed.data,
        actor = this.directory.self(token).user
      const state = this.directory.enterprise(),
        target = edit ? (form.get('target') ?? '') : '',
        action = imported ? 'import-member' : edit ? 'update-member' : 'create-member',
        fingerprint = createHash('sha256').update(JSON.stringify(imported ? { ...parsed.data, password } : edit ? { ...parsed.data, target, revision: form.get('revision') } : parsed.data)).digest('hex')
      if (edit && !accountName.safeParse(target).success) throw new AccessError(400)
      if (!roles.allows(token, org, 'members.write', edit ? { user: target } : { department })) throw new AccessError(403)
      if (edit && !this.directory.managesCompany(token, org) && this.directory.enrolledMember(org, target).member.role === 'admin') throw new AccessError(403)
      const prior = state.changes.find(
        c => c.org === org && c.actor === actor && c.action === action && c.details?.requestId === requestId,
      )
      if (prior) {
        if (prior.details?.fingerprint !== fingerprint) throw new AccessError(409)
        return { user: prior.target, id: prior.id }
      }
      const current = edit ? state.people.find(row => row.user === target) : undefined
      if (edit) {
        this.directory.enrolledMember(org, target)
        if (form.get('revision') !== String(state.revision)) throw new AccessError(409)
        if (!imported && department !== (this.group.departmentOf(org, target) ?? '')) throw new AccessError(409)
        if (details.userId !== (current?.details?.userId ?? target)) throw new MemberCreationError({ userId: 'invalid' })
      }
      if (credential && edit && !current?.temporary && (!current?.created || !!current.credential)) throw new AccessError(409)
      if (imported && department && !roles.allows(token, org, 'members.write', { department })) throw new AccessError(403)
      const selected = indexDepartments(this.group.hierarchy(org).departments).byId.get(department)
      if (!selected && (!edit || department)) throw new MemberCreationError({ department: 'invalid' })
      if (selected && selected.depth >= 10) throw new MemberCreationError({ department: 'department-depth' })
      const additional = [...new Set(otherDepartments)].filter(id => id !== department)
      for (const id of additional) {
        if (!this.group.hierarchy(org).departments.some(d => d.id === id)) throw new MemberCreationError({ otherDepartments: 'invalid' })
        if (!roles.allows(token, org, 'members.write', { department: id })) throw new AccessError(403)
      }
      if (seat !== 'keep') {
        if (!roles.allows(token, org, 'seats.write', edit ? { user: target } : { department })) throw new AccessError(403)
        const used = this.directory.subjects().filter(m => m.org === org && this.directory.entitled(m.user)).length
        const limit = state.limits.find(row => row.org === org)?.seats
        if (seat === 'grant' && (!edit || !this.directory.entitled(target)) && limit !== undefined && used >= limit) throw new AccessError(409)
      }
      const people = this.directory.subjects().filter(m => m.org === org),
        errors: MemberErrors = {}
      for (const member of people) {
        if (edit && member.user === target) continue
        const existing = state.people.find(p => p.user === member.user)?.details
        const aliases = [memberAlias(member.user), ...memberAliases(existing)]
        for (const key of ['username', 'phone', 'email'] as const) {
          if (details[key] && aliases.includes(memberAlias(details[key]))) errors[key] = 'duplicate'
        }
        if (details.userId && details.userId === (existing?.userId ?? member.user)) errors.userId = 'duplicate'
      }
      if (Object.keys(errors).length) throw new MemberCreationError(errors, 409)
      const user = edit ? target : randomUUID().replaceAll('-', '')
      if (edit) {
        if (current) { current.name = name; current.details = { ...details, userId: details.userId } }
        else state.people.push({ user, name, details: { ...details, userId: details.userId } })
      } else state.people.push({
        user,
        name,
        created: true,
        entitled: false,
        department,
        details: { ...details, userId: details.userId || user },
      })
      const saved = state.people.find(row => row.user === user)
      assert(saved)
      saved.otherDepartments = additional
      saved.departmentGeneration = edit ? this.directory.enrolledMember(org, user).generation : 0
      if (imported && edit) saved.primary = { department, generation: saved.departmentGeneration }
      if (credential) { saved.credential = credential; saved.temporary = true }
      if (seat !== 'keep') {
        saved.entitled = seat === 'grant'
        if (this.group.departmentsOf) this.allocations().manual(state, org, user, seat === 'grant')
      }
      const entry = {
        id: randomUUID(),
        org,
        actor,
        target: user,
        action,
        reason: '',
        time: new Date().toISOString(),
        revision: ++state.revision,
        details: { requestId, fingerprint, department },
      }
      state.changes.push(entry)
      await this.directory.saveEnterprise(state, edit ? [] : [{ org, user }])
      return { user, id: entry.id }
    })
  }

  private plan(token: string, org: string, form: URLSearchParams): AccessPreview {
    const parsed = commands.safeParse(Object.fromEntries(form))
    if (!parsed.success) throw new AccessError(400)
    const cmd = parsed.data,
      ledger = this.directory.enterprise(),
      hierarchy = this.group.hierarchy(org)
    const actor = this.directory.self(token)
    const company = this.directory.managesCompany(token, org)
    if (cmd.operation !== 'eligibility' && !company) throw new AccessError(403)
    if ('department' in cmd && cmd.department && !hierarchy.departments.some(row => row.id === cmd.department))
      throw new AccessError(400)
    const subjects = this.directory.subjects()
    const target = 'target' in cmd ? subjects.find(row => row.org === org && row.user === cmd.target) : undefined
    if ('target' in cmd && (!target || target.status !== (cmd.operation === 'restore' ? 'revoked' : 'active')))
      throw new AccessError(403)
    const rows: ImportRow[] = []
    const used = subjects.filter(row => row.org === org && this.directory.entitled(row.user)).length
    const limit = ledger.limits.find(row => row.org === org)?.seats
    if (cmd.operation === 'import') {
      if (!this.directory.localPasswords) throw new AccessError(403)
      const seen = new Set<string>()
      for (const [index, line] of cmd.rows.trim().split(/\r?\n/u).entries()) {
        const [user = '', name = '', ...extra] = line.split('\t').map(value => value.trim())
        const prior = subjects.find(row => row.user === user),
          person = ledger.people.find(row => row.user === user)
        const aliasUsed = subjects.some(
          row =>
            row.org === org &&
            row.user !== user &&
            memberAliases(ledger.people.find(p => p.user === row.user)?.details).includes(memberAlias(user)),
        )
        const result =
          !accountName.safeParse(user).success || !displayName.safeParse(name).success || extra.length
            ? 'invalid'
            : aliasUsed
              ? 'conflict'
              : seen.has(user)
                ? 'duplicate'
                : !prior
                  ? 'new'
                  : prior.org !== org
                    ? 'conflict'
                    : prior.status !== 'active'
                      ? 'inactive'
                      : (this.group.departmentOf(org, user) ?? '') !== cmd.department
                        ? 'conflict'
                        : (person?.name ?? user) === name
                          ? 'skip'
                          : 'update'
        seen.add(user)
        rows.push({ line: index + 1, user, name, result })
      }
    } else if (cmd.operation === 'eligibility') {
      if (!target || !this.allows(token, org, 'entitle', target)) throw new AccessError(403)
      if (cmd.decision === 'grant' && !this.directory.entitled(target.user) && limit !== undefined && used >= limit)
        throw new AccessError(409)
    } else if (cmd.operation === 'limit' && cmd.seats !== '' && Number(cmd.seats) < used) throw new AccessError(409)
    else if (
      cmd.operation === 'password' &&
      (!this.directory.localPasswords || !target || (target.role === 'admin' && actor.user !== target.user))
    )
      throw new AccessError(403)
    else if (
      cmd.operation === 'delegate' &&
      (!cmd.expires ||
        !z.iso.datetime({ offset: true }).safeParse(cmd.expires).success ||
        Date.parse(cmd.expires) <= Date.now())
    )
      throw new AccessError(400)
    const current = target ? this.directory.entitled(target.user) : undefined
    if (
      target &&
      ((cmd.operation === 'promote' && target.role === 'admin') ||
        (cmd.operation === 'demote' && target.role === 'member') ||
        ((cmd.operation === 'demote' || cmd.operation === 'revoke') &&
          target.role === 'admin' &&
          !subjects.some(
            row => row.org === org && row.user !== target.user && row.role === 'admin' && row.status === 'active',
          )))
    )
      throw new AccessError(409)
    const modelImpact =
      cmd.operation === 'eligibility' && target
        ? this.models?.decisions(this.directory, target, cmd.decision === 'grant')
        : undefined
    const generation =
      cmd.operation === 'revoke' && target ? this.directory.enrolledMember(org, target.user).generation : undefined
    const handover = this.group.resources?.().departures
    if (cmd.operation === 'revoke' && cmd.successor === cmd.target) throw new AccessError(400)
    const departure =
      cmd.operation === 'revoke' && target
        ? {
          assets: handover?.assets(org, target.user) ?? [],
          successorGeneration: cmd.successor
            ? this.directory.enrolledMember(org, cmd.successor).generation
            : undefined,
          sessions: this.directory.affectedSessions(token, org, target.user),
          eligible: this.directory.entitled(target.user),
          delegations: ledger.delegations.filter(
            r =>
              r.org === org &&
                r.user === target.user &&
                r.generation === generation &&
                Date.parse(r.expires) > Date.now(),
          ).length,
          connectors: [
            ...new Set(
              this.group.mapping?.connectorBindings
                ?.filter(r => r.org === org && r.user === target.user && r.generation === generation)
                .map(r => r.connector),
            ),
          ],
        }
        : undefined
    const review = this.directory.reviewId(
      JSON.stringify([
        actor.user,
        org,
        cmd,
        ledger.revision,
        hierarchy.revision,
        rows,
        current,
        used,
        target?.role,
        modelImpact,
        departure,
      ]),
    )
    return { cmd, review, rows, current, used, limit, modelImpact, departure }
  }

  /** Preview exactly the validated operation the server can commit.
   * @param token Active actor.
   * @param org Target company.
   * @param form Proposed change.
   * @returns Redacted impact and revision-bound review identifier.
   */
  preview(token: string, org: string, form: URLSearchParams): AccessPreview {
    return this.plan(token, org, form)
  }

  /** Commit a reviewed operation, its audit reference and any imported members atomically.
   * @param token Active actor.
   * @param org Target company.
   * @param form Change with review identifier and reason.
   * @returns Audit reference and per-row import results.
   */
  async apply(token: string, org: string, form: URLSearchParams): Promise<{ id: string; rows: ImportRow[] }> {
    const service = this.group.resources?.().departures
    if (service && form.get('operation') === 'revoke' && this.directory.managesCompany(token, org)) {
      const ledger = this.directory.enterprise(),
        prior = ledger.departures?.find(
          d => d.org === org && d.review === form.get('review') && d.by === this.directory.self(token).user,
        )
      if (prior) {
        if (
          prior.user !== form.get('target') ||
          (prior.successor ?? '') !== (form.get('successor') ?? '') ||
          ledger.changes.find(c => c.id === prior.id)?.reason !== form.get('reason')?.trim()
        )
          throw new AccessError(409)
        return { id: prior.id, rows: [] }
      }
    }
    const proposed = this.plan(token, org, form)
    const reason = displayName.safeParse(form.get('reason'))
    if (!reason.success) throw new AccessError(400)
    const fingerprint =
      proposed.cmd.operation === 'import'
        ? createHash('sha256')
          .update(JSON.stringify([proposed.cmd, reason.data]))
          .digest('hex')
        : undefined
    const replay = () => {
      if (!fingerprint) return undefined
      const actor = this.directory.self(token)
      const prior = this.directory
        .enterprise()
        .changes.find(
          row =>
            row.org === org &&
            row.actor === actor.user &&
            row.imported?.review === form.get('review') &&
            row.imported.fingerprint === fingerprint,
        )
      return prior?.imported ? { id: prior.id, rows: prior.imported.rows } : undefined
    }
    const previous = replay()
    if (previous) return previous
    if (proposed.review !== form.get('review')) throw new AccessError(409)
    const { cmd } = proposed
    if (
      cmd.operation === 'restore' ||
      cmd.operation === 'revoke' ||
      cmd.operation === 'promote' ||
      cmd.operation === 'demote'
    ) {
      const id = randomUUID()
      const jobs = cmd.operation === 'revoke' && service ? await service.prepare(org, cmd.target) : []
      await this.directory.change(token, org, cmd.target, cmd.operation, '', (ledger) => {
        const checked = this.plan(token, org, form)
        if (checked.review !== form.get('review')) throw new AccessError(409)
        if (cmd.operation === 'revoke' && service && checked.departure) {
          const by = this.directory.self(token).user
          service.commit(ledger, {
            id,
            review: checked.review,
            org,
            user: cmd.target,
            generation: this.directory.enrolledMember(org, cmd.target).generation,
            by,
            responsible: by,
            at: new Date().toISOString(),
            ...(cmd.successor ? { successor: cmd.successor } : {}),
            assets: checked.departure.assets,
            jobs,
          })
        }
        return {
          id,
          org,
          actor: this.directory.self(token).user,
          action: cmd.operation,
          target: cmd.target,
          time: new Date().toISOString(),
          reason: reason.data,
          revision: this.directory.enterprise().revision + 1,
        }
      })
      if (cmd.operation === 'revoke') service?.dispatch()
      return { id, rows: [] }
    }
    const operation = cmd.operation
    const credential = operation === 'password' ? await hashPassword(form.get('password') ?? '') : undefined
    return this.directory.serialize(async () => {
      const { review, rows } = this.plan(token, org, form)
      const repeated = replay()
      if (repeated) return repeated
      if (review !== form.get('review')) throw new AccessError(409)
      const state = this.directory.enterprise()
      const additions: { user: string; org: string }[] = []
      const target = 'target' in cmd ? cmd.target : org
      const person = (user: string) => {
        let row = state.people.find(item => item.user === user)
        if (!row) {
          row = { user }
          state.people.push(row)
        }
        return row
      }
      switch (operation) {
        case 'import':
          for (const row of rows.filter(item => item.result === 'update')) person(row.user).name = row.name
          for (const row of rows.filter(item => item.result === 'new')) {
            additions.push({ user: row.user, org })
            state.people.push({
              user: row.user,
              name: row.name,
              created: true,
              entitled: false,
              ...(cmd.department ? { department: cmd.department } : {}),
            })
          }
          break
        case 'password':
          if (!credential) throw new AccessError(400)
          Object.assign(person(target), { credential, temporary: true })
          break
        case 'eligibility':
          person(target).entitled = cmd.decision === 'grant'
          if (this.group.departmentsOf) this.allocations().manual(state, org, target, cmd.decision === 'grant')
          break
        case 'limit':
          state.limits = state.limits.filter(row => row.org !== org)
          if (cmd.seats !== '') state.limits.push({ org, seats: Number(cmd.seats) })
          break
        case 'delegate':
        case 'undelegate':
          state.delegations = state.delegations.filter(
            row =>
              !(
                row.user === target &&
                row.org === org &&
                row.department === cmd.department &&
                (cmd.operation === 'delegate' || (row.actions.includes('entitle') ? 'entitle' : 'inspect') === cmd.duty)
              ),
          )
          if (cmd.operation === 'delegate' && cmd.expires)
            state.delegations.push({
              user: target,
              org,
              department: cmd.department,
              expires: new Date(cmd.expires).toISOString(),
              generation: this.directory.enrolledMember(org, target).generation,
              descendants: cmd.descendants === 'on',
              actions: cmd.duty === 'entitle' ? ['inspect', 'entitle'] : ['inspect'],
            })
          break
      }
      const entry: EnterpriseState['changes'][number] = {
        id: randomUUID(),
        revision: ++state.revision,
        time: new Date().toISOString(),
        org,
        actor: this.directory.self(token).user,
        target,
        action: cmd.operation === 'eligibility' ? 'eligibility-' + cmd.decision : cmd.operation,
        reason: reason.data,
        ...('department' in cmd ? { details: { department: cmd.department } } : {}),
      }
      if (cmd.operation === 'delegate' || cmd.operation === 'undelegate')
        entry.details = {
          department: cmd.department,
          duty: cmd.duty,
          descendants: cmd.descendants,
          expires: cmd.expires ?? '',
        }
      if (cmd.operation === 'limit') entry.details = { limit: cmd.seats }
      if (cmd.operation === 'eligibility')
        entry.details = { before: String(proposed.current), after: String(cmd.decision === 'grant') }
      if (cmd.operation === 'import' && fingerprint) entry.imported = { review, fingerprint, rows }
      state.changes.push(entry)
      await this.directory.saveEnterprise(state, additions)
      if (cmd.operation === 'password') this.directory.invalidate(target)
      return { id: entry.id, rows }
    })
  }
}
