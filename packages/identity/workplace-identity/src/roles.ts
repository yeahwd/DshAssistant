/** Live company-role authority with atomic, revision-checked administration. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AccessError, type Directory } from './access.ts'
import { departmentBranch, indexDepartments } from './departments.ts'
import type { GroupOffice } from './group.ts'
import { roleId, rolePermission, roleScope, roleState, type RoleState, type RolePermission, type RoleScope } from './role-state.ts'

type Definition = RoleState['definitions'][number]
type Binding = RoleState['bindings'][number]
type Hierarchy = Pick<GroupOffice, 'hierarchy' | 'departmentOf'> & Partial<Pick<GroupOffice, 'departmentsOf'>>
type Audience = Set<string> | null
type RoleSnapshot = {
  revision: number
  superadmin: boolean
  definitions: (Definition & { editable: boolean; addChild: boolean })[]
  bindings: Binding[]
  members: (Pick<ReturnType<Directory['subjects']>[number], 'user' | 'role'> & { name: string; department: string })[]
  permissions: ReturnType<Directory['permissions']['list']>
  departments: ReturnType<Hierarchy['hierarchy']>['departments']
}
const target = z.union([roleId, z.literal('superadmin')])
const subjects = z.array(z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/u)).min(1).max(500)
const command = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('save'), id: roleId.optional(), parent: roleId.optional(), name: roleState.shape.definitions.element.shape.name, description: z.string().trim().max(80), distribute: z.boolean(), permissions: z.array(rolePermission), users: z.array(z.string()).max(500), scope: roleScope }).strict(),
  z.object({ operation: z.literal('delete'), id: roleId }).strict(),
  z.object({ operation: z.literal('assign'), id: target, users: subjects, scope: roleScope }).strict(),
  z.object({ operation: z.literal('remove'), id: target, users: subjects, all: z.boolean() }).strict(),
])
const submission = z.object({ revision: z.int().nonnegative(), requestId: z.uuidv4(), command })

/** Role changes retain actionable reasons without exposing internal failures. */
export class RoleError extends AccessError {
  constructor(readonly reason: 'invalid' | 'denied' | 'stale' | 'duplicate' | 'children' | 'assigned' | 'last-admin' | 'parent-permissions' | 'scope', status: 400 | 403 | 409) { super(status) }
}

/** Read current assignments for every decision; no grant is cached in login sessions. */
export class CompanyRoles {
  constructor(private readonly directory: Directory, private readonly group: Hierarchy) {}

  private state(): RoleState { return this.directory.enterprise().roles ?? { definitions: [], bindings: [] } }

  private live(row: Binding): boolean {
    const member = this.directory.subjects().find(m => m.org === row.org && m.user === row.user)
    return member?.status === 'active' && this.directory.enrolledMember(row.org, row.user).generation === row.generation
  }

  private chain(state: RoleState, role: Definition): Definition[] {
    const result = [role]
    while (result.at(-1)?.parent) {
      const parent = state.definitions.find(r => r.org === role.org && r.id === result.at(-1)?.parent)
      if (!parent || result.some(r => r.id === parent.id) || !parent.distribute) return []
      result.push(parent)
    }
    return result
  }

  private audience(org: string, user: string, scope: RoleScope): Audience {
    if (scope.kind === 'all') return null
    const tree = indexDepartments(this.group.hierarchy(org).departments)
    const ids = scope.kind === 'own' ? this.group.departmentsOf?.(org, user) ?? [this.group.departmentOf(org, user)] : scope.departments
    return new Set(ids.flatMap(id => id && tree.byId.has(id) ? [...departmentBranch(tree, id)] : []))
  }

  private effective(state: RoleState, row: Binding, visited = new Set<string>()): Audience {
    if (visited.has(row.id) || !this.live(row)) return new Set()
    const role = state.definitions.find(r => r.org === row.org && r.id === row.role)
    if (!role || !this.chain(state, role).length) return new Set()
    const scope = this.audience(row.org, row.user, row.scope)
    if (!row.authority) return scope
    const owner = state.bindings.find(b => b.id === row.authority && b.org === row.org)
    if (!owner || !this.chain(state, role).slice(1).some(r => r.id === owner.role)) return new Set()
    const cap = this.effective(state, owner, new Set([...visited, row.id]))
    return cap === null ? scope : scope === null ? cap : new Set([...scope].filter(d => cap.has(d)))
  }

  private grants(token: string, org: string, state = this.state()): Binding[] {
    const actor = this.directory.self(token)
    return actor.org === org ? state.bindings.filter(b => b.org === org && b.user === actor.user && this.live(b)) : []
  }

  private covers(audience: Audience, org: string, subject?: { user?: string; department?: string }): boolean {
    if (!subject) return audience === null || audience.size > 0
    if (subject.user && !this.directory.subjects().some(m => m.org === org && m.user === subject.user)) return false
    if (subject.user && this.directory.subjects().some(m => m.org === org && m.user === subject.user && m.status !== 'active')) return audience === null
    const deps = subject.department ? [subject.department] : subject.user
      ? this.group.departmentsOf?.(org, subject.user) ?? [this.group.departmentOf(org, subject.user)]
      : []
    return audience === null || deps.some(dep => !!dep && audience.has(dep))
  }

  /** Check a permission and optional current member or destination department.
   * @param token Live session.
   * @param org Company being administered.
   * @param permission Administrative action.
   * @param subject Member or department affected by the action.
   * @returns Whether a live grant covers the action and target.
   */
  allows(token: string, org: string, permission: RolePermission, subject?: { user?: string; department?: string }): boolean {
    const metadata = this.directory.permissions.list().find(p => p.id === permission)
    if (!metadata) return false
    if (this.directory.managesCompany(token, org)) return this.covers(null, org, subject)
    const state = this.state()
    return this.grants(token, org, state).some((binding) => {
      const role = state.definitions.find(r => r.org === org && r.id === binding.role)
      const chain = role && this.chain(state, role)
      if (!chain?.length || !chain.every(r => r.permissions.includes(permission))) return false
      const scope = this.effective(state, binding)
      if (metadata.scope === 'company' && scope !== null) return false
      return this.covers(scope, org, subject)
    })
  }

  /** Check an unrestricted company grant for policy-wide operations.
   * @param token Live session.
   * @param org Company.
   * @param permission Required administrative permission.
   * @param includeAdministrator Whether company administrators satisfy the permission without an explicit role.
   * @returns Whether a live role covers the whole company.
   */
  allowsAll(token: string, org: string, permission: RolePermission, includeAdministrator = true): boolean {
    if (!this.directory.permissions.list().some(p => p.id === permission)) return false
    if (includeAdministrator && this.directory.managesCompany(token, org)) return true
    const state = this.state()
    return this.grants(token, org, state).some((binding) => {
      const role = state.definitions.find(r => r.org === org && r.id === binding.role)
      const chain = role && this.chain(state, role)
      return !!chain?.length && chain.every(r => r.permissions.includes(permission)) && this.effective(state, binding) === null
    })
  }

  /** Determine whether the role workspace is available, including read-only inspection of one's own role.
   * @param token Live session.
   * @param org Selected company.
   * @returns Whether any role assignment or super-administrator authority exists.
   */
  available(token: string, org: string): boolean { return this.directory.managesCompany(token, org) || this.grants(token, org).length > 0 }

  private authority(
    token: string, org: string, parent: string | undefined, permissions: RolePermission[], state: RoleState,
  ): Binding | undefined {
    if (this.directory.managesCompany(token, org)) return undefined
    const upstream = state.definitions.find(r => r.org === org && r.id === parent)
    if (!upstream) throw new RoleError('denied', 403)
    const ancestors = this.chain(state, upstream)
    const authority = this.grants(token, org, state).find(b =>
      ancestors.some(r => r.id === b.role && r.distribute && permissions.every(p => r.permissions.includes(p))) &&
      this.covers(this.effective(state, b), org))
    if (!authority) throw new RoleError('denied', 403)
    return authority
  }

  private subset(scope: Audience, cap: Audience): boolean { return cap === null || (scope !== null && [...scope].every(d => cap.has(d))) }

  /** Company role tree, visible assignments, and the permitted editor actions.
   * @param token Live session.
   * @param org Selected company.
   * @returns Detached role records restricted to the actor's role hierarchy and management audience.
   */
  snapshot(token: string, org: string): RoleSnapshot {
    if (!this.available(token, org)) throw new RoleError('denied', 403)
    const state = this.state(), superadmin = this.directory.managesCompany(token, org), actor = this.directory.self(token)
    const grants = this.grants(token, org, state)
    const definitions = state.definitions.filter(r => r.org === org &&
      (superadmin || grants.some(b => this.chain(state, r).some(p => p.id === b.role))))
    const editable = (r: Definition) => superadmin || grants.some(b =>
      this.chain(state, r).slice(1).some(p => p.id === b.role && p.distribute) && this.covers(this.effective(state, b), org))
    const bindings = state.bindings.filter(b => b.org === org && this.live(b) && definitions.some(r => r.id === b.role) &&
      (superadmin || b.user === actor.user || grants.some((g) => {
        const role = definitions.find(r => r.id === b.role)
        const scope = this.effective(state, g)
        return role && this.chain(state, role).slice(1).some(p => p.id === g.role && p.distribute) &&
        this.covers(scope, org, { user: b.user }) && this.subset(this.effective(state, b), scope)
      })))
    const members = this.directory.subjects().filter(m => m.org === org && m.status === 'active' && (superadmin || grants.some(b => this.covers(this.effective(state, b), org, { user: m.user }))))
    const names = this.directory.memberNames(token, org)
    return {
      revision: this.directory.enterprise().revision, superadmin,
      definitions: definitions.map(r => ({
        ...r, editable: editable(r),
        addChild: r.distribute && (editable(r) || grants.some(b => b.role === r.id && this.covers(this.effective(state, b), org))),
      })),
      bindings,
      members: members.map(m => ({ user: m.user, name: names.get(m.user) ?? m.user, role: m.role, department: this.group.departmentOf(org, m.user) ?? '' })),
      permissions: this.directory.permissions.list(),
      departments: this.group.hierarchy(org).departments
        .filter(d => superadmin || grants.some(b => this.covers(this.effective(state, b), org, { department: d.id })))
        .map((d, _, visible) => d.parentId && !visible.some(p => p.id === d.parentId) ? { id: d.id, name: d.name } : d),
    }
  }

  /** Apply a reviewed role change and its audit receipt in one serialized identity write.
   * @param token Live session, rechecked after preceding writes.
   * @param org Target company.
   * @param input Untrusted command with revision and retry identifier.
   * @returns Changed role identifier and committed ledger revision.
   */
  async change(token: string, org: string, input: unknown): Promise<{ id: string; revision: number }> {
    const parsed = submission.safeParse(input)
    if (!parsed.success) throw new RoleError('invalid', 400)
    return this.directory.serialize(async () => {
      const { command: cmd, requestId, revision } = parsed.data
      const actor = this.directory.self(token), ledger = this.directory.enterprise()
      const state = ledger.roles ?? { definitions: [], bindings: [] }
      const superadmin = this.directory.managesCompany(token, org)
      if (actor.org !== org && !superadmin) throw new RoleError('denied', 403)
      const fingerprint = createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex')
      const prior = ledger.changes.find(c => c.org === org && c.actor === actor.user && c.action === 'role-' + cmd.operation && c.details?.requestId === requestId)
      if (prior && cmd.operation === 'delete') {
        this.authority(token, org, prior.details?.parent || undefined, [], state)
        if (prior.details?.fingerprint !== fingerprint) throw new RoleError('stale', 409)
        return { id: prior.target, revision: prior.revision }
      }
      const role = 'id' in cmd ? state.definitions.find(r => r.org === org && r.id === cmd.id) : undefined
      const builtin = cmd.id === 'superadmin'
      if (cmd.operation !== 'save' && !builtin && !role) throw new RoleError('denied', 403)
      if (cmd.operation === 'save' && cmd.id && !role) throw new RoleError('denied', 403)
      if (builtin && !superadmin) throw new RoleError('denied', 403)
      const parent = cmd.operation === 'save' ? cmd.parent : role?.parent
      if (role && cmd.operation === 'save' && role.parent !== parent) throw new RoleError('invalid', 400)
      const permissions = cmd.operation === 'save' ? [...new Set(cmd.permissions)] : role?.permissions ?? []
      const metadata = this.directory.permissions.list()
      if (cmd.operation === 'save' && permissions.some(p => !metadata.some(m => m.id === p))) throw new RoleError('invalid', 400)
      const global = (values: string[]) => values.some(id => metadata.some(m => m.id === id && m.scope === 'company'))
      const authority = builtin ? undefined : this.authority(token, org, parent, permissions, state)
      if (prior) {
        if (prior.details?.fingerprint !== fingerprint) throw new RoleError('stale', 409)
        return { id: prior.target, revision: prior.revision }
      }
      if (ledger.revision !== revision) throw new RoleError('stale', 409)
      const cap = authority ? this.effective(state, authority) : null
      if (role && cmd.operation === 'save' && authority && state.bindings.some(b =>
        b.role === role.id && this.live(b) &&
        (!this.covers(cap, org, { user: b.user }) || !this.subset(this.effective(state, b), cap))))
        throw new RoleError('scope', 403)
      let id: string = cmd.id ?? ''
      const grants: string[] = [], removals: string[] = []
      const assign = (key: Definition['id'], users: string[], scope: RoleScope) => {
        if (!users.length) return
        if (scope.kind === 'departments' && scope.departments.some(d => !this.group.hierarchy(org).departments.some(row => row.id === d))) throw new RoleError('scope', 400)
        const definition = state.definitions.find(r => r.id === key && r.org === org)
        if (definition && global(definition.permissions) && scope.kind !== 'all') throw new RoleError('scope', 400)
        for (const user of new Set(users)) {
          const { generation } = this.directory.enrolledMember(org, user)
          if (!this.covers(cap, org, { user }) || !this.subset(this.audience(org, user, scope), cap)) throw new RoleError('scope', 403)
          const existing = state.bindings.find(b => b.org === org && b.role === key && b.user === user && b.generation === generation)
          if (existing && !superadmin && !this.subset(this.effective(state, existing), cap)) throw new RoleError('scope', 403)
          state.bindings = state.bindings.filter(b => !(b.org === org && b.role === key && b.user === user))
          state.bindings.push({
            id: existing?.id ?? roleState.shape.bindings.element.shape.id.parse(randomUUID()),
            org, role: key, user, generation, scope, ...(authority ? { authority: authority.id } : {}),
          })
        }
      }
      if (cmd.operation === 'save') {
        if (permissions.some((p) => { const required = metadata.find(m => m.id === p)?.requires; return required && !permissions.includes(required) })) throw new RoleError('invalid', 400)
        const upstream = state.definitions.find(r => r.org === org && r.id === parent)
        if (parent && (!upstream?.distribute || permissions.some(p => !upstream.permissions.includes(p)))) throw new RoleError('parent-permissions', 400)
        if (state.definitions.some(r => r.org === org && r.id !== cmd.id && r.name.toLocaleLowerCase() === cmd.name.toLocaleLowerCase())) throw new RoleError('duplicate', 409)
        if (role && state.definitions.some(r => r.parent === role.id && (!cmd.distribute || r.permissions.some(p => !permissions.includes(p))))) throw new RoleError('children', 409)
        if (role && global(permissions) && state.bindings.some(b => b.role === role.id && b.scope.kind !== 'all')) throw new RoleError('scope', 400)
        const definition: Definition = {
          id: role?.id ?? roleId.parse(randomUUID()), org, name: cmd.name, description: cmd.description,
          distribute: cmd.distribute, permissions, ...(parent ? { parent } : {}),
        }
        if (upstream && this.chain(state, upstream).length >= 10) throw new RoleError('invalid', 400)
        state.definitions = state.definitions.filter(r => r.id !== definition.id)
        state.definitions.push(definition)
        id = definition.id
        if (cmd.id && cmd.users.length) throw new RoleError('invalid', 400)
        assign(definition.id, cmd.users, cmd.scope)
      } else if (cmd.operation === 'delete' && role) {
        if (state.definitions.some(r => r.parent === role.id)) throw new RoleError('children', 409)
        if (state.bindings.some(b => b.role === role.id && this.live(b))) throw new RoleError('assigned', 409)
        state.definitions = state.definitions.filter(r => r.id !== role.id)
        state.bindings = state.bindings.filter(b => b.role !== role.id)
      } else if (cmd.operation === 'assign') {
        if (builtin) {
          if (cmd.scope.kind !== 'all') throw new RoleError('scope', 400)
          for (const user of new Set(cmd.users)) if (this.directory.enrolledMember(org, user).member.role !== 'admin') grants.push(user)
        } else if (role) assign(role.id, cmd.users, cmd.scope)
      } else if (cmd.operation === 'remove') {
        if (cmd.all && !superadmin) throw new RoleError('denied', 403)
        for (const user of new Set(cmd.users)) {
          const member = this.directory.enrolledMember(org, user).member
          const existing = state.bindings.find(b => b.org === org && b.role === cmd.id && b.user === user && this.live(b))
          if (!builtin && !existing) throw new RoleError('stale', 409)
          if (!this.covers(cap, org, { user }) || (existing && !this.subset(this.effective(state, existing), cap))) throw new RoleError('scope', 403)
          if ((builtin || cmd.all) && member.role === 'admin') removals.push(user)
        }
        state.bindings = state.bindings.filter(b => !(b.org === org && cmd.users.includes(b.user) && (cmd.all || b.role === cmd.id)))
        if (cmd.all) ledger.delegations = ledger.delegations.filter(b => !(b.org === org && cmd.users.includes(b.user)))
      }
      if (removals.length && !this.directory.subjects().some(m => m.org === org && m.status === 'active' && m.role === 'admin' && !removals.includes(m.user))) throw new RoleError('last-admin', 409)
      ledger.roles = state
      ledger.changes.push({ id: randomUUID(), org, actor: actor.user, target: id, action: 'role-' + cmd.operation, reason: '', time: new Date().toISOString(), revision: ++ledger.revision, details: { requestId, fingerprint, parent: parent ?? '', command: JSON.stringify(cmd) } })
      if (grants.length || removals.length) await this.directory.saveRoleAdministrators(ledger, org, actor.user, grants, removals)
      else await this.directory.saveEnterprise(ledger)
      return { id, revision: ledger.revision }
    })
  }
}
