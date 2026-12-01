/** Scoped directory APIs for private application tokens and employee-consented tokens. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { GroupOffice } from './group.ts'
import { groupCommand } from './group.ts'
import { departmentBranch, indexDepartments } from './departments.ts'
import { EnterpriseOffice } from './enterprise.ts'
import { IntegrationStore } from './integration-store.ts'
import { OpenApplications, type OpenApplicationGrant } from './open-applications.ts'
import { IntegrationError } from './integration-security.ts'
import type { IntegrationId } from './integration-state.ts'

const page = z.object({
  page: z.int().min(1).default(1),
  pageSize: z.int().min(1).max(100).default(20),
})
const query = page
  .extend({
    id: z.string().optional(),
    ids: z.array(z.string()).max(100).optional(),
    user: z.string().optional(),
    department: z.string().optional(),
    query: z.string().max(128).default(''),
    status: z.enum(['active', 'revoked', 'all']).default('active'),
    descendants: z.boolean().default(false),
  })
  .strict()
const groupInput = z
  .object({
    id: z.uuidv4(),
    revision: z.int().nonnegative(),
    name: z.string().trim().min(1).max(128),
    description: z.string().max(512),
    users: z.array(z.string()).max(10000),
  })
  .strict()
const lifecycle = z.object({ users: z.array(z.string()).min(1).max(100), requestId: z.uuidv4() }).strict()

/** Directory mutations reuse the account and department owners and retain their protection rules. */
export class OpenDirectory {
  constructor(
    private readonly store: IntegrationStore,
    private readonly group: GroupOffice,
    private readonly applications: OpenApplications,
  ) {}
  private departments(grant: OpenApplicationGrant, write = false): Set<string> {
    const hierarchy = this.group.hierarchy(grant.app.org)
    if (!grant.user && grant.app.directoryScope.all) return new Set(hierarchy.departments.map(d => d.id))
    const tree = indexDepartments(hierarchy.departments),
      result = new Set<string>()
    if (!grant.user)
      for (const id of grant.app.directoryScope.departments)
        for (const child of departmentBranch(tree, id)) result.add(child)
    if (!write)
      for (const user of this.applications.members(grant))
        for (const id of this.group.departmentsOf(grant.app.org, user)) result.add(id)
    return result
  }
  /** Execute one named directory operation with token-type-specific authorization.
   * @param bearer Application access token, never an administrator session.
   * @param operation Directory read or mutation name.
   * @param payload Strict JSON operation fields.
   * @returns Filtered records, pagination metadata or durable mutation receipts.
   */
  async execute(bearer: string, operation: string, payload: unknown): Promise<unknown> {
    const writes = new Set([
      'CreateDepartment',
      'UpdateDepartment',
      'DeleteDepartment',
      'CreateUser',
      'UpdateUser',
      'DeleteUser',
      'EnableUser',
      'DisableUsers',
      'CreateGroup',
      'UpdateGroup',
      'DeleteGroup',
    ])
    const grant = await this.applications.grant(bearer, writes.has(operation)),
      org = grant.app.org,
      members = new Set(this.applications.members(grant)),
      departments = this.departments(grant, writes.has(operation))
    const requireUser = (user: string) => {
      if (!members.has(user)) throw new IntegrationError('directory-scope-denied', 403)
    }
    const requireDepartment = (department: string) => {
      if (!departments.has(department)) throw new IntegrationError('directory-scope-denied', 403)
    }
    if (!writes.has(operation)) {
      const parsed = query.safeParse(payload)
      if (!parsed.success) throw new IntegrationError('invalid-request')
      const params = parsed.data,
        hierarchy = this.group.hierarchy(org),
        profiles = this.store.directory.enterprise().people
      const paginate = <T>(items: T[]) => ({
        items: items.slice((params.page - 1) * params.pageSize, params.page * params.pageSize),
        total: items.length,
        page: params.page,
        pageSize: params.pageSize,
      })
      const userRows = this.store.directory
        .subjects()
        .filter(m => members.has(m.user) && (params.status === 'all' || m.status === params.status))
        .map((m) => {
          const profile = profiles.find(p => p.user === m.user)
          return {
            id: m.user,
            name: profile?.name ?? m.user,
            userId: profile?.details?.userId ?? m.user,
            username: profile?.details?.username ?? m.user,
            email: profile?.details?.email ?? '',
            phone: profile?.details?.phone ?? '',
            status: m.status,
            departmentIds: this.group.departmentsOf(org, m.user).filter(d => departments.has(d)),
            employeeNumber: profile?.details?.employeeNumber ?? '',
            position: profile?.details?.position ?? '',
          }
        })
      const deptRows = hierarchy.departments
        .filter(d => departments.has(d.id))
        .map(d => ({
          id: d.id,
          name: d.name,
          parentId: d.parentId && departments.has(d.parentId) ? d.parentId : '',
          leader: d.leader && members.has(d.leader) ? d.leader : '',
          memberCount: userRows.filter(u => u.departmentIds.includes(d.id)).length,
        }))
      const groups = this.store
        .read()
        .groups.filter(g => g.org === org)
        .filter(g => (!grant.user && grant.app.directoryScope.all) || g.users.some(user => members.has(user)))
        .map(g => ({
          ...g,
          users: g.users.filter(user => members.has(user)),
        }))
      switch (operation) {
        case 'GetCompany':
          if (grant.user) throw new IntegrationError('application-token-required', 403)
          return {
            id: org,
            name: this.group.mapping?.companies.find(c => c.org === org)?.name ?? org,
            departmentRevision: this.group.hierarchy(org).revision,
          }
        case 'GetDepartment':
          requireDepartment(params.id ?? '')
          return deptRows.find(d => d.id === params.id)
        case 'GetDepartments':
          for (const id of params.ids ?? []) requireDepartment(id)
          return deptRows.filter(d => params.ids?.includes(d.id))
        case 'ListRootDepartments':
          return paginate(deptRows.filter(d => !d.parentId))
        case 'ListChildDepartments': {
          requireDepartment(params.id ?? '')
          const ids = params.descendants
            ? departmentBranch(indexDepartments(hierarchy.departments), params.id ?? '')
            : undefined
          return paginate(deptRows.filter(d => (ids ? d.id !== params.id && ids.has(d.id) : d.parentId === params.id)))
        }
        case 'SearchDepartments':
          return paginate(deptRows.filter(d => d.name.toLowerCase().includes(params.query.toLowerCase())))
        case 'GetUser':
          requireUser(params.id ?? '')
          return userRows.find(u => u.id === params.id) ?? null
        case 'GetUsers':
          for (const id of params.ids ?? []) requireUser(id)
          return userRows.filter(u => params.ids?.includes(u.id))
        case 'ListDepartmentUsers': {
          requireDepartment(params.department ?? '')
          const ids = params.descendants
            ? departmentBranch(indexDepartments(hierarchy.departments), params.department ?? '')
            : new Set([params.department ?? ''])
          return paginate(userRows.filter(u => u.departmentIds.some(id => ids.has(id))))
        }
        case 'SearchUsers':
          return paginate(
            userRows.filter(u =>
              [u.id, u.name, u.username, u.email, u.phone].some(value =>
                value.toLowerCase().includes(params.query.toLowerCase()),
              ),
            ),
          )
        case 'GetGroup': {
          const found = groups.find(g => g.id === params.id)
          if (!found) throw new IntegrationError('directory-scope-denied', 403)
          return found
        }
        case 'ListGroups':
          return paginate(groups.filter(g => g.name.toLowerCase().includes(params.query.toLowerCase())))
        case 'ListGroupUsers': {
          const found = groups.find(g => g.id === params.id)
          if (!found) throw new IntegrationError('directory-scope-denied', 403)
          return paginate(userRows.filter(u => found.users.includes(u.id)))
        }
        case 'ListUserGroups':
          requireUser(params.user ?? '')
          return paginate(groups.filter(g => g.users.includes(params.user ?? '')))
        default:
          throw new IntegrationError('operation-unavailable')
      }
    }
    const token = this.store.authority(org, grant.app.actor, grant.app.actorGeneration)
    try {
      let result: unknown
      if (['CreateDepartment', 'UpdateDepartment', 'DeleteDepartment'].includes(operation)) {
        const parsed = z
          .object({
            revision: z.int().nonnegative(),
            requestId: z.uuidv4(),
            id: z.uuidv4().optional(),
            name: z.string().optional(),
            parentId: z.string().optional(),
            leader: z.string().optional(),
          })
          .strict()
          .safeParse(payload)
        if (!parsed.success) throw new IntegrationError('invalid-request')
        const data = parsed.data
        if (data.id) requireDepartment(data.id)
        if (data.parentId) requireDepartment(data.parentId)
        else if (!grant.app.directoryScope.all) throw new IntegrationError('directory-scope-denied', 403)
        if (data.leader) requireUser(data.leader)
        const action =
          operation === 'CreateDepartment'
            ? 'department'
            : operation === 'UpdateDepartment'
              ? 'edit-department'
              : 'delete-department'
        const command = groupCommand.parse({
          action,
          id: data.id,
          name: data.name,
          parentId: data.parentId ?? '',
          leader: data.leader ?? '',
          requestId: data.requestId,
        })
        result = await this.group.change(token, org, data.revision, command)
      } else if (['CreateUser', 'UpdateUser'].includes(operation)) {
        const parsed = z
          .object({
            name: z.string(),
            username: z.string(),
            userId: z.string(),
            email: z.string(),
            phone: z.string(),
            employeeNumber: z.string(),
            position: z.string(),
            joinedOn: z.string(),
            department: z.string(),
            otherDepartments: z.array(z.string()).default([]),
            requestId: z.uuidv4(),
            target: z.string().optional(),
          })
          .strict()
          .safeParse(payload)
        if (!parsed.success) throw new IntegrationError('invalid-request')
        const data = parsed.data
        requireDepartment(data.department)
        for (const id of data.otherDepartments) requireDepartment(id)
        if (operation === 'UpdateUser') requireUser(data.target ?? '')
        else if (data.target) throw new IntegrationError('invalid-request')
        const { target, ...fields } = data
        const form = new URLSearchParams({
          ...fields,
          otherDepartments: data.otherDepartments.join(','),
          seat: 'keep',
        })
        result = await new EnterpriseOffice(this.store.directory, this.group).synchronizeMember(
          token,
          org,
          form,
          target,
        )
      } else if (['EnableUser', 'DisableUsers', 'DeleteUser'].includes(operation)) {
        const parsed = lifecycle.safeParse(payload)
        if (!parsed.success) throw new IntegrationError('invalid-request')
        if (operation !== 'DisableUsers' && parsed.data.users.length !== 1)
          throw new IntegrationError('invalid-request')
        for (const user of parsed.data.users) requireUser(user)
        const results: { user: string; status: string; reason?: string }[] = []
        for (const user of parsed.data.users) {
          try {
            await this.store.directory.change(
              token,
              org,
              user,
              operation === 'EnableUser' ? 'restore' : operation === 'DeleteUser' ? 'close' : 'revoke',
              user,
              undefined,
              {
                id: parsed.data.requestId + ':' + user,
                fingerprint: operation,
              },
            )
            results.push({ user, status: 'success' })
          } catch (_error) {
            results.push({
              user,
              status: 'failed',
              reason: 'directory-protected',
            })
          }
        }
        result = { items: results }
      } else {
        if (!grant.app.directoryScope.all) throw new IntegrationError('company-scope-required', 403)
        const saved = operation === 'DeleteGroup' ? undefined : groupInput.parse(payload)
        const data = saved ?? z.object({ id: z.uuidv4(), revision: z.int().positive() }).strict().parse(payload)
        if (saved) for (const user of saved.users) requireUser(user)
        result = await this.store.write((state) => {
          const prior = state.groups.find(g => g.id === data.id && g.org === org)
          if (operation === 'CreateGroup' ? !!prior || data.revision !== 0 : !prior || prior.revision !== data.revision)
            throw new IntegrationError('stale-configuration', 409)
          state.groups = state.groups.filter(g => g !== prior)
          if (saved)
            state.groups.push({
              ...saved,
              id: data.id as IntegrationId,
              org,
              revision: (prior?.revision ?? 0) + 1,
            })
          return { id: data.id }
        })
      }
      await this.store.write((state) => {
        this.store.audit(state, org, grant.app.id, 'directory-' + operation, randomUUID())
      })
      return result
    } finally {
      this.store.directory.logout(token)
    }
  }
}
