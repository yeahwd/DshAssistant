/** Company-local onboarding validates aliases and commits profile, membership and audit together. */
import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished } from 'vitest'
import { Directory, accountsSchema, workplaceDomain, hashPassword } from '../src/access.ts'
import { EnterpriseOffice } from '../src/enterprise.ts'

async function fixture() {
  let state = structuredClone(workplaceDomain.global.initial),
    fail = false
  const directory = new Directory(
    {
      global: {
        get: () => state,
        set: async (next) => {
          if (fail) throw Error('Storage unavailable')
          state = structuredClone(next)
        },
      },
    },
    { local: true, authenticate: async login => login },
    60000,
    16,
    true,
  )
  onTestFinished(() => directory.stop())
  await directory.bootstrap(
    accountsSchema.parse([
      { user: 'boss', org: 'north', role: 'admin' },
      { user: 'head', org: 'south', role: 'admin' },
      { user: 'employee', org: 'north', role: 'member' },
    ]),
  )
  const north = randomUUID(),
    south = randomUUID()
  const office = new EnterpriseOffice(directory, {
    hierarchy: org => ({ revision: 1, departments: [{ id: org === 'north' ? north : south, name: '研发部' }] }),
    departmentOf: (_org, user) => directory.initialDepartment(user),
  })
  const body = (fields: Record<string, string> = {}) =>
    new URLSearchParams({
      name: '林青',
      department: north,
      requestId: randomUUID(),
      username: 'lin',
      phone: '',
      email: '',
      userId: '',
      employeeNumber: '',
      position: '',
      joinedOn: '',
      ...fields,
    })
  return {
    directory,
    office,
    body,
    north,
    south,
    boss: directory.openSession('boss'),
    head: directory.openSession('head'),
    employee: directory.openSession('employee'),
    rejectWrites: () => {
      fail = true
    },
  }
}

it('edits contact aliases with one retryable receipt while retaining identity, department and credentials', async () => {
  const f = await fixture()
  const created = await f.office.createMember(f.boss, 'north', f.body({ userId: 'EMP-01' }))
  const member = f.office.members(f.boss, 'north').find(row => row.user === created.user)!
  const edit = f.body({ target: created.user, revision: String(member.revision), userId: 'EMP-01', name: '林青云', username: 'lin.updated', email: 'lin@example.test' })
  const receipt = await f.office.updateMember(f.boss, 'north', edit)
  expect(await f.office.updateMember(f.boss, 'north', edit)).toEqual(receipt)
  const saved = f.office.members(f.boss, 'north').find(row => row.user === created.user)!
  expect(saved).toMatchObject({ name: '林青云', user: created.user, department: f.north, entitled: false, pendingActivation: true, details: { userId: 'EMP-01', username: 'lin.updated', email: 'lin@example.test' } })
  expect(f.directory.enterprise().changes.filter(row => row.action === 'update-member')).toHaveLength(1)
  expect(f.directory.enterprise().people.find(row => row.user === created.user)?.credential).toBeUndefined()
  await expect(f.office.updateMember(f.employee, 'north', edit)).rejects.toMatchObject({ status: 403 })
  await expect(f.office.updateMember(f.head, 'south', edit)).rejects.toMatchObject({ status: 403 })
})

it('rejects conflicting profile edits, identity replacement and duplicate aliases without changing stored members', async () => {
  const f = await fixture()
  const created = await f.office.createMember(f.boss, 'north', f.body({ userId: 'EMP-02' }))
  const current = f.office.members(f.boss, 'north').find(row => row.user === created.user)!
  const edit = (fields: Record<string, string> = {}) => f.body({ target: created.user, revision: String(current.revision), userId: 'EMP-02', ...fields })
  await expect(f.office.updateMember(f.boss, 'north', edit({ userId: 'other' }))).rejects.toMatchObject({ status: 400 })
  await expect(f.office.updateMember(f.boss, 'north', edit({ username: 'boss' }))).rejects.toMatchObject({ status: 409 })
  await expect(f.office.updateMember(f.boss, 'north', edit({ department: f.south }))).rejects.toMatchObject({ status: 409 })
  const outcomes = await Promise.allSettled([
    f.office.updateMember(f.boss, 'north', edit({ name: 'First edit' })),
    f.office.updateMember(f.boss, 'north', edit({ name: 'Second edit' })),
  ])
  expect(outcomes.filter(row => row.status === 'fulfilled')).toHaveLength(1)
  expect(outcomes.filter(row => row.status === 'rejected')).toHaveLength(1)
  expect(f.office.members(f.boss, 'north').find(row => row.user === created.user)?.name).toBe('First edit')
  const before = f.directory.enterprise()
  f.rejectWrites()
  await expect(f.office.updateMember(f.boss, 'north', edit({ revision: String(before.revision), name: 'Uncommitted' }))).rejects.toThrow('Storage unavailable')
  expect(f.directory.enterprise()).toEqual(before)
})

it('reports the retained field errors and makes no partial account', async () => {
  const f = await fixture()
  await expect(
    f.office.createMember(
      f.boss,
      'north',
      f.body({ name: '', username: '', email: 'not-email', joinedOn: '2026-02-30' }),
    ),
  ).rejects.toMatchObject({ status: 400, errors: { name: 'invalid', email: 'invalid', joinedOn: 'invalid' } })
  await expect(f.office.createMember(f.boss, 'north', f.body({ username: '' }))).rejects.toMatchObject({
    errors: { username: 'identity-required' },
  })
  await expect(f.office.createMember(f.boss, 'north', f.body({ department: f.south }))).rejects.toMatchObject({
    errors: { department: 'invalid' },
  })
  expect(f.directory.subjects()).toHaveLength(3)
  expect(f.directory.enterprise().changes).toEqual([])
})

it('commits one account for concurrent identical submissions and refuses a changed retry', async () => {
  const f = await fixture(),
    body = f.body({
      email: 'lin@example.test',
      phone: '+8613800000000',
      userId: 'EMP-001',
      position: '产品经理',
      joinedOn: '2026-11-01',
    })
  const [one, two] = await Promise.all([
    f.office.createMember(f.boss, 'north', body),
    f.office.createMember(f.boss, 'north', body),
  ])
  expect(two).toEqual(one)
  expect(f.directory.subjects()).toHaveLength(4)
  const person = f.office.members(f.boss, 'north').find(p => p.user === one.user)
  expect({
    name: person?.name,
    department: person?.department,
    entitled: person?.entitled,
    details: person?.details,
  }).toEqual({
    name: '林青',
    department: f.north,
    entitled: false,
    details: {
      email: 'lin@example.test',
      phone: '+8613800000000',
      username: 'lin',
      userId: 'EMP-001',
      employeeNumber: '',
      position: '产品经理',
      joinedOn: '2026-11-01',
    },
  })
  body.set('name', '修改后的姓名')
  await expect(f.office.createMember(f.boss, 'north', body)).rejects.toMatchObject({ status: 409 })
  expect(f.directory.enterprise().changes).toHaveLength(1)
})

it('rejects duplicate aliases, including legacy accounts and batch imports', async () => {
  const f = await fixture()
  await f.office.createMember(
    f.boss,
    'north',
    f.body({ email: 'lin@example.test', phone: '+8613800000000', userId: 'EMP-001' }),
  )
  await expect(
    f.office.createMember(
      f.boss,
      'north',
      f.body({ username: 'LIN', email: 'LIN@example.test', phone: '+8613800000000', userId: 'EMP-001' }),
    ),
  ).rejects.toMatchObject({
    status: 409,
    errors: { username: 'duplicate', email: 'duplicate', phone: 'duplicate', userId: 'duplicate' },
  })
  await expect(f.office.createMember(f.boss, 'north', f.body({ username: 'BOSS' }))).rejects.toMatchObject({
    errors: { username: 'duplicate' },
  })
  const plan = f.office.preview(
    f.boss,
    'north',
    new URLSearchParams({ operation: 'import', rows: 'lin\t批量重名', department: f.north }),
  )
  expect(plan.rows.map(r => r.result)).toEqual(['conflict'])
})

it('resolves phone and email login and requires company scope for repeated usernames', async () => {
  const f = await fixture()
  const first = await f.office.createMember(
    f.boss,
    'north',
    f.body({ email: 'lin@example.test', phone: '+8613800000000' }),
  )
  const second = await f.office.createMember(f.head, 'south', f.body({ department: f.south }))
  const state = f.directory.enterprise(),
    credential = await hashPassword('Testing private password')
  for (const row of state.people) row.credential = credential
  await f.directory.saveEnterprise(state)
  await expect(f.directory.login('lin', 'test')).rejects.toMatchObject({ status: 401 })
  expect(f.directory.self(await f.directory.login('LIN', 'test', 'north')).user).toBe(first.user)
  expect(f.directory.self(await f.directory.login('lin', 'test', 'south')).user).toBe(second.user)
  expect(f.directory.self(await f.directory.login('LIN@EXAMPLE.TEST', 'test')).user).toBe(first.user)
  expect(f.directory.self(await f.directory.login('+8613800000000', 'test')).user).toBe(first.user)
  await expect(f.directory.login('lin@example.test', 'test', 'south')).rejects.toMatchObject({ status: 401 })
})

it('does not persist membership or audit when the directory commit fails', async () => {
  const f = await fixture()
  f.rejectWrites()
  await expect(f.office.createMember(f.boss, 'north', f.body())).rejects.toThrow('Storage unavailable')
  expect(f.directory.subjects()).toHaveLength(3)
  expect(f.directory.enterprise().people).toEqual([])
  expect(f.directory.enterprise().changes).toEqual([])
})

it('preserves an existing subject login when another company chooses the same alias', async () => {
  const f = await fixture()
  await f.office.createMember(f.head, 'south', f.body({ username: 'employee', department: f.south }))
  expect(f.directory.self(await f.directory.login('employee', 'test')).user).toBe('employee')
})

it('denies an employee and an administrator of another company', async () => {
  const f = await fixture()
  await expect(f.office.createMember(f.employee, 'north', f.body())).rejects.toMatchObject({ status: 403 })
  await expect(f.office.createMember(f.head, 'north', f.body())).rejects.toMatchObject({ status: 403 })
  expect(f.directory.enterprise().changes).toEqual([])
})
