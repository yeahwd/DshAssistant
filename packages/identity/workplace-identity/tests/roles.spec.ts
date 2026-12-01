/** Role authority is scoped, enrollment-bound and committed atomically with administrator changes. */
import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished } from 'vitest'
import { Directory, accountsSchema, workplaceDomain } from '../src/access.ts'
import { CompanyRoles } from '../src/roles.ts'
import { EnterpriseOffice } from '../src/enterprise.ts'

async function fixture() {
  let state = structuredClone(workplaceDomain.global.initial), fail = false
  const directory = new Directory({ global: { get: () => state, set: async (next) => { if (fail) throw Error('Disk unavailable'); state = structuredClone(next) } } }, { local: true, authenticate: async login => login }, 60000, 32, true)
  onTestFinished(() => directory.stop())
  await directory.bootstrap(accountsSchema.parse(['boss', 'manager', 'helper', 'employee', 'outside', 'foreign'].map(user => ({ user, org: user === 'foreign' ? 'south' : 'north', role: ['boss', 'foreign'].includes(user) ? 'admin' : 'member' }))))
  const parent = randomUUID(), child = randomUUID(), other = randomUUID()
  const assignments = new Map([['manager', parent], ['helper', child], ['employee', child], ['outside', other]])
  const group = { hierarchy: () => ({ revision: 0, departments: [{ id: parent, name: 'Engineering' }, { id: child, name: 'Products', parentId: parent }, { id: other, name: 'Finance' }] }), departmentOf: (_org: string, user: string) => assignments.get(user) ?? directory.initialDepartment(user) }
  const roles = new CompanyRoles(directory, group)
  const office = new EnterpriseOffice(directory, group)
  const tokens = Object.fromEntries(directory.subjects().map(m => [m.user, directory.openSession(m.user)]))
  const payload = (command: object) => ({ requestId: randomUUID(), revision: directory.enterprise().revision, command })
  const create = async (fields: object = {}) => roles.change(tokens.boss!, 'north', payload({ operation: 'save', name: 'Department administrator', description: 'Scoped operations', distribute: true, permissions: ['members.read', 'members.write', 'seats.read', 'seats.write'], users: ['manager'], scope: { kind: 'own' }, ...fields }))
  return {
    directory, roles, office, group, assignments, parent, child, other, tokens, payload, create,
    fail: (value: boolean) => { fail = value },
  }
}

it('enforces own-department scopes against profile reads, creation and seat decisions in the same live session', async () => {
  const f = await fixture(), role = await f.create()
  expect(f.directory.managesCompany(f.tokens.manager!, 'north')).toBe(false)
  expect(f.office.members(f.tokens.manager!, 'north').map(m => m.user)).toEqual(['manager', 'helper', 'employee'])
  const create = (department: string) => new URLSearchParams({ name: 'New colleague', department, requestId: randomUUID(), username: 'new.' + randomUUID(), phone: '', email: '', userId: '', employeeNumber: '', position: '', joinedOn: '' })
  await expect(f.office.createMember(f.tokens.manager!, 'north', create(f.other))).rejects.toMatchObject({ status: 403 })
  const added = await f.office.createMember(f.tokens.manager!, 'north', create(f.child))
  expect(f.office.members(f.tokens.manager!, 'north').some(m => m.user === added.user)).toBe(true)
  const seat = new URLSearchParams({ operation: 'eligibility', target: 'employee', decision: 'revoke' })
  seat.set('review', f.office.preview(f.tokens.manager!, 'north', seat).review)
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'assign', id: role.id, users: ['manager'], scope: { kind: 'departments', departments: [f.other] } }))
  await expect(f.office.apply(f.tokens.manager!, 'north', seat)).rejects.toMatchObject({ status: 403 })
  expect(f.directory.entitled('employee')).toBe(true)
  expect(f.office.members(f.tokens.manager!, 'north').map(m => m.user)).toEqual(['outside'])
})

it('caps child permissions and grants, and withdraws descendants when the parent assignment is removed', async () => {
  const f = await fixture(), root = await f.create()
  const createChild = (fields: object = {}) => f.payload({ operation: 'save', parent: root.id, name: 'Assistant administrator', description: '', distribute: true, permissions: ['members.read', 'seats.read', 'seats.write'], users: ['helper'], scope: { kind: 'own' }, ...fields })
  await expect(f.roles.change(f.tokens.manager!, 'north', createChild({ permissions: ['departments.read'] }))).rejects.toMatchObject({ status: 403 })
  await expect(f.roles.change(f.tokens.manager!, 'north', createChild({ scope: { kind: 'all' } }))).rejects.toMatchObject({ status: 403 })
  await expect(f.roles.change(f.tokens.manager!, 'north', createChild({ users: ['outside'] }))).rejects.toMatchObject({ status: 403 })
  const child = await f.roles.change(f.tokens.manager!, 'north', createChild())
  expect(f.roles.allows(f.tokens.helper!, 'north', 'seats.write', { user: 'employee' })).toBe(true)
  await expect(f.roles.change(f.tokens.helper!, 'north', f.payload({ operation: 'assign', id: root.id, users: ['outside'], scope: { kind: 'all' } }))).rejects.toMatchObject({ status: 403 })
  await expect(f.roles.change(f.tokens.manager!, 'north', f.payload({ operation: 'remove', id: child.id, users: ['helper'], all: true }))).rejects.toMatchObject({ status: 403 })
  f.assignments.set('helper', f.other)
  expect(f.roles.allows(f.tokens.helper!, 'north', 'seats.write', { user: 'outside' })).toBe(false)
  f.assignments.set('helper', f.child)
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'remove', id: root.id, users: ['manager'], all: false }))
  expect(f.roles.allows(f.tokens.helper!, 'north', 'seats.write', { user: 'employee' })).toBe(false)
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'assign', id: root.id, users: ['manager'], scope: { kind: 'all' } }))
  expect(f.roles.allows(f.tokens.helper!, 'north', 'seats.write', { user: 'employee' })).toBe(false)
})

it('retains one administrator, unions roles, and atomically removes all managed grants', async () => {
  const f = await fixture(), one = await f.create(), two = await f.create({ name: 'Company inspector', distribute: false, permissions: ['members.read'], scope: { kind: 'all' } })
  await expect(f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'remove', id: 'superadmin', users: ['boss'], all: false }))).rejects.toMatchObject({ reason: 'last-admin' })
  expect(f.roles.allows(f.tokens.manager!, 'north', 'members.read', { user: 'outside' })).toBe(true)
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'remove', id: two.id, users: ['manager'], all: false }))
  expect(f.roles.allows(f.tokens.manager!, 'north', 'members.read', { user: 'outside' })).toBe(false)
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'assign', id: 'superadmin', users: ['manager'], scope: { kind: 'all' } }))
  expect(f.directory.managesCompany(f.tokens.manager!, 'north')).toBe(true)
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'remove', id: one.id, users: ['manager'], all: true }))
  expect(f.directory.managesCompany(f.tokens.manager!, 'north')).toBe(false)
  expect(f.roles.available(f.tokens.manager!, 'north')).toBe(false)
})

it('rejects cross-company and fabricated roles, retains writes on failure, and returns one receipt for a retry', async () => {
  const f = await fixture(), root = await f.create()
  const body = f.payload({ operation: 'assign', id: root.id, users: ['helper'], scope: { kind: 'own' } })
  await expect(f.roles.change(f.tokens.foreign!, 'north', body)).rejects.toMatchObject({ status: 403 })
  await expect(f.roles.change(f.tokens.boss!, 'south', body)).rejects.toMatchObject({ status: 403 })
  await expect(f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'assign', id: randomUUID(), users: ['helper'], scope: { kind: 'own' } }))).rejects.toMatchObject({ status: 403 })
  const before = f.directory.enterprise(); f.fail(true)
  await expect(f.roles.change(f.tokens.boss!, 'north', body)).rejects.toThrow('Disk unavailable')
  expect(f.directory.enterprise()).toEqual(before)
  f.fail(false)
  const [a, b] = await Promise.all([f.roles.change(f.tokens.boss!, 'north', body), f.roles.change(f.tokens.boss!, 'north', body)])
  expect(a).toEqual(b)
  expect(f.directory.enterprise().changes.filter(r => r.details?.requestId === body.requestId)).toHaveLength(1)
  await expect(f.roles.change(f.tokens.boss!, 'north', { ...body, command: { ...body.command, scope: { kind: 'all' } } })).rejects.toMatchObject({ status: 409 })
})

it('requires dependency permissions and empty roles for deletion, and rejects stale edits', async () => {
  const f = await fixture()
  await expect(f.create({ permissions: ['seats.write'] })).rejects.toMatchObject({ reason: 'invalid' })
  await expect(f.create({ permissions: ['departments.read', 'departments.write'] })).rejects.toMatchObject({ reason: 'scope' })
  const role = await f.create({ users: [], distribute: false })
  const body = f.payload({ operation: 'delete', id: role.id })
  const removed = await f.roles.change(f.tokens.boss!, 'north', body)
  expect(await f.roles.change(f.tokens.boss!, 'north', body)).toEqual(removed)
  const root = await f.create()
  await expect(f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'delete', id: root.id }))).rejects.toMatchObject({ reason: 'assigned' })
  const stale = f.payload({ operation: 'assign', id: root.id, users: ['helper'], scope: { kind: 'all' } })
  await f.roles.change(f.tokens.boss!, 'north', f.payload({ operation: 'assign', id: root.id, users: ['employee'], scope: { kind: 'all' } }))
  await expect(f.roles.change(f.tokens.boss!, 'north', stale)).rejects.toMatchObject({ reason: 'stale' })
})

it('does not revive a role after employee revocation and reenrollment', async () => {
  const f = await fixture(); await f.create()
  await f.directory.change(f.tokens.boss!, 'north', 'manager', 'revoke', 'manager')
  await f.directory.change(f.tokens.boss!, 'north', 'manager', 'restore', 'manager')
  const login = f.directory.openSession('manager')
  expect(f.roles.available(login, 'north')).toBe(false)
  expect(f.roles.allows(login, 'north', 'members.read')).toBe(false)
  expect(new CompanyRoles(f.directory, f.group).allows(login, 'north', 'members.read')).toBe(false)
})

it('prevents a department delegate from changing a role that grants authority outside their scope', async () => {
  const f = await fixture(), parent = await f.create()
  const child = await f.create({ parent: parent.id, name: 'Company-wide child', permissions: ['members.read'], users: ['outside'], scope: { kind: 'all' } })
  await expect(f.roles.change(f.tokens.manager!, 'north', f.payload({
    operation: 'save', id: child.id, parent: parent.id, name: 'Company-wide child', description: '',
    distribute: false, permissions: ['members.read', 'members.write'], users: [], scope: { kind: 'own' },
  }))).rejects.toMatchObject({ reason: 'scope', status: 403 })
  expect(f.roles.allows(f.tokens.outside!, 'north', 'members.write')).toBe(false)
})
