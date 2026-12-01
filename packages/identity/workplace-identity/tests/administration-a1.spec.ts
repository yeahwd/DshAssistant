/** Directory workflows retain atomic row writes, live authority and retryable partial results. */
import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished } from 'vitest'
import ExcelJS from 'exceljs'
import type { KvTable, TableKeyOf, TableValueOf } from '@deepseek-ai/dsh-storage-domain'
import { Directory, accountsSchema, workplaceDomain } from '../src/access.ts'
import { GroupOffice, groupDomain, groupMapping } from '../src/group.ts'
import { CompanyRoles } from '../src/roles.ts'
import { EnterpriseOffice } from '../src/enterprise.ts'
import { CompanySeats } from '../src/seats.ts'
import { DirectoryVisibility } from '../src/visibility.ts'
import { MemberWorkbooks, memberWorkbookColumns } from '../src/member-workbook.ts'
import { MemberBatch } from '../src/member-batch.ts'
import { WorkplaceConsolePages } from '../src/console-pages.ts'
import { listen } from '../src/http.ts'
import { WorkplaceModels } from '../src/models.ts'
import { seatPage } from '../src/seat-page.ts'
import { visibilityPage } from '../src/visibility-page.ts'

async function fixture() {
  let state = structuredClone(workplaceDomain.global.initial), fail = false
  const owners: { seats?: CompanySeats; visibility?: DirectoryVisibility; group?: GroupOffice } = {}
  const directory: Directory = new Directory({ global: { get: () => state, set: async (next) => { if (fail) throw Error('Disk unavailable'); state = structuredClone(next) } } }, { local: true, authenticate: async login => login }, 60000, 32, true, undefined, undefined, undefined, undefined, (_org, user) => user === 'protected', undefined, () => owners.seats, (org, viewer, target) => owners.visibility?.decision(org, viewer, target).visible ?? true, (token, org, user) => owners.group ? new CompanyRoles(directory, owners.group).allows(token, org, 'members.write', { user }) : false, undefined, (token, org, permission) => owners.group ? new CompanyRoles(directory, owners.group).allowsAll(token, org, permission, false) : false)
  onTestFinished(() => directory.stop())
  await directory.bootstrap(accountsSchema.parse(['boss', 'manager', 'staff', 'other', 'protected', 'foreign'].map(user => ({ user, org: user === 'foreign' ? 'south' : 'north', role: ['boss', 'foreign'].includes(user) ? 'admin' : 'member' }))))
  type Key = TableKeyOf<typeof groupDomain, 'companies'>
  type Value = TableValueOf<typeof groupDomain, 'companies'>
  type Table = KvTable<Key, Value>
  const records = new Map<Key, Value>()
  const table: Table = { get: key => records.get(key), entries: () => records.entries(), keys: () => records.keys(), get size() { return records.size }, put: async (key, value) => { records.set(key, structuredClone(value)) }, delete: async key => records.delete(key), deleteMany: async keys => keys.reduce((n, key) => n + Number(records.delete(key)), 0), update: async (key, transform) => { const value = records.get(key); if (!value) throw Error('Missing record'); const next = transform(value); records.set(key, next); return next } }
  const group = new GroupOffice({ table: () => table }, directory, undefined, () => ({ library: undefined, jobs: undefined }))
  owners.group = group
  const tokens = Object.fromEntries(directory.subjects().map(m => [m.user, directory.openSession(m.user)]))
  const boss = tokens.boss!
  const createDepartment = (name: string, parentId?: string) => group.change(boss, 'north', group.hierarchy('north').revision, { action: 'department', name, ...(parentId ? { parentId } : {}), requestId: randomUUID() })
  const engineering = (await createDepartment('Engineering')).id, finance = (await createDepartment('Finance')).id
  const assign = (user: string, department: string) => group.change(boss, 'north', group.hierarchy('north').revision, { action: 'assign', user, department, requestId: randomUUID() })
  await assign('manager', engineering); await assign('staff', engineering); await assign('other', finance)
  const initial = directory.enterprise()
  for (const member of directory.subjects()) {
    let person = initial.people.find(p => p.user === member.user)
    if (!person) { person = { user: member.user }; initial.people.push(person) }
    person.entitled = false
  }
  await directory.saveEnterprise(initial)
  const seats = new CompanySeats(directory, group), visibility = new DirectoryVisibility(directory, group)
  owners.seats = seats; owners.visibility = visibility
  await directory.saveEnterprise(directory.enterprise())
  const office = new EnterpriseOffice(directory, group), roles = new CompanyRoles(directory, group)
  const form = (fields: Record<string, string> = {}) => new URLSearchParams({ name: 'New colleague', department: engineering, requestId: randomUUID(), username: 'employee.' + randomUUID(), phone: '', email: '', userId: '', employeeNumber: '', position: '', joinedOn: '', ...fields })
  const seat = (command: object) => seats.change(boss, 'north', { requestId: randomUUID(), revision: directory.enterprise().revision, ...command })
  const selector = (users: string[] = [], departments: string[] = []) => ({ all: false, users, departments })
  const rule = (values: object) => visibility.change(boss, 'north', { requestId: randomUUID(), revision: directory.enterprise().revision, operation: 'save', rule: { id: randomUUID(), kind: 'hidden', name: 'Visibility', description: '', targets: selector(), allowed: selector(), exempt: selector(), ...values } })
  return { directory, group, records, roles, office, seats, visibility, tokens, boss, form, engineering, finance,
    assign, createDepartment, seat, selector, rule, fail: (value: boolean) => { fail = value } }
}

it('saves additional departments and seat choices atomically, and retries one immutable creation receipt', async () => {
  const f = await fixture(), form = f.form({ otherDepartments: f.finance, seat: 'grant' })
  f.fail(true); await expect(f.office.createMember(f.boss, 'north', form)).rejects.toThrow('Disk unavailable'); f.fail(false)
  const first = await f.office.createMember(f.boss, 'north', form)
  expect(await f.office.createMember(f.boss, 'north', form)).toEqual(first)
  expect(f.group.departmentsOf('north', first.user)).toEqual([f.engineering, f.finance])
  expect(f.directory.entitled(first.user)).toBe(true)
  await expect(f.group.change(f.boss, 'north', f.group.hierarchy('north').revision, { action: 'delete-department', id: f.finance })).rejects.toMatchObject({ reason: 'members' })
  expect(f.directory.enterprise().changes.filter(c => c.details?.requestId === form.get('requestId'))).toHaveLength(1)
})

it('edits department details with immutable IDs and rejects cycles, duplicate names and foreign leaders', async () => {
  const f = await fixture(), child = (await f.createDepartment('Child', f.engineering)).id
  const edit = { action: 'edit-department' as const, id: f.engineering, name: 'Engineering office', parentId: '', leader: 'manager', requestId: randomUUID() }
  const result = await f.group.change(f.boss, 'north', f.group.hierarchy('north').revision, edit)
  expect(result.id).toBe(f.engineering)
  expect(await f.group.change(f.boss, 'north', 0, edit)).toEqual(result)
  expect(f.group.hierarchy('north').departments.find(d => d.id === f.engineering)).toMatchObject({ name: edit.name, leader: 'manager' })
  for (const fields of [{ parentId: child }, { name: 'Finance' }, { leader: 'foreign' }]) await expect(f.group.change(f.boss, 'north', f.group.hierarchy('north').revision, { ...edit, ...fields, requestId: randomUUID() })).rejects.toBeInstanceOf(Error)
})

it('deduplicates automatic and manual sources, honors capacity and blacklist, and reclaims only the deleted policy', async () => {
  const f = await fixture(), ledger = f.directory.enterprise(); ledger.limits.push({ org: 'north', seats: 2 }); await f.directory.saveEnterprise(ledger)
  await f.seat({ operation: 'policy', department: f.engineering, mode: 'automatic' })
  expect(f.seats.snapshot(f.boss, 'north').used).toBe(2)
  await f.seat({ operation: 'grant', users: ['staff'] }); expect(f.seats.snapshot(f.boss, 'north').used).toBe(2)
  await expect(f.seat({ operation: 'grant', users: ['other'] })).rejects.toMatchObject({ status: 409 })
  await expect(f.seat({ operation: 'release', users: ['staff'] })).rejects.toMatchObject({ status: 409 })
  await f.seat({ operation: 'block', users: ['staff'] }); expect(f.directory.entitled('staff')).toBe(false)
  await expect(f.seat({ operation: 'grant', users: ['staff'] })).rejects.toMatchObject({ status: 409 })
  await f.seat({ operation: 'unblock', users: ['staff'] }); expect(f.directory.entitled('staff')).toBe(true)
  const id = f.seats.snapshot(f.boss, 'north').policies[0]!.id
  await f.seat({ operation: 'delete-policy', id, retain: true })
  expect(f.seats.snapshot(f.boss, 'north').members.find(m => m.user === 'staff')!.grants.map(g => g.source)).toEqual(['manual'])
  await f.seat({ operation: 'release', users: ['staff'] }); expect(f.directory.entitled('staff')).toBe(false)
})

it('allocates login policies only on verified login and removes grants after a department move', async () => {
  const f = await fixture()
  await f.seat({ operation: 'policy', department: f.finance, mode: 'login' })
  expect(f.directory.entitled('other')).toBe(false)
  await f.directory.login('other', 'fixture-key'); expect(f.directory.entitled('other')).toBe(true)
  await f.assign('other', f.engineering); expect(f.directory.entitled('other')).toBe(false)
  await f.assign('other', f.finance); expect(f.directory.entitled('other')).toBe(false)
  await f.directory.login('other', 'fixture-key'); expect(f.directory.entitled('other')).toBe(true)
})

it('deletes selected policies atomically and preserves independent manual grants across retries', async () => {
  const f = await fixture()
  await f.seat({ operation: 'policy', department: f.engineering, mode: 'automatic' })
  await f.seat({ operation: 'policy', department: f.finance, mode: 'automatic' })
  await f.seat({ operation: 'grant', users: ['staff'] })
  const ids = f.seats.snapshot(f.boss, 'north').policies.map(p => p.id)
  const before = f.directory.enterprise()
  await expect(f.seat({ operation: 'delete-policies', ids: [...ids, randomUUID()], retain: false })).rejects.toMatchObject({ status: 409 })
  expect(f.directory.enterprise()).toEqual(before)
  const command = { operation: 'delete-policies', ids, retain: false, revision: before.revision, requestId: randomUUID() }
  await expect(f.seats.change(f.tokens.other!, 'north', command)).rejects.toMatchObject({ status: 403 })
  f.fail(true)
  await expect(f.seats.change(f.boss, 'north', command)).rejects.toThrow('Disk unavailable')
  f.fail(false)
  expect(f.directory.enterprise()).toEqual(before)
  const receipt = await f.seats.change(f.boss, 'north', command)
  expect(await f.seats.change(f.boss, 'north', command)).toEqual(receipt)
  expect(f.seats.snapshot(f.boss, 'north').policies).toHaveLength(0)
  expect(f.directory.entitled('staff')).toBe(true)
  expect(f.directory.entitled('manager')).toBe(false)
  expect(f.directory.entitled('other')).toBe(false)
  await f.seat({ operation: 'policy', department: f.finance, mode: 'automatic' })
  await f.seat({ operation: 'delete-policies', ids: f.seats.snapshot(f.boss, 'north').policies.map(p => p.id), retain: true })
  expect(f.seats.snapshot(f.boss, 'north').members.find(m => m.user === 'other')!.grants.map(g => g.source)).toEqual(['manual'])
})

it('limits a department seat page and its member picker to the selected policy branch', async () => {
  const f = await fixture()
  await f.seat({ operation: 'policy', department: f.finance, mode: 'login' })
  const policy = f.seats.snapshot(f.boss, 'north').policies[0]!
  const html = seatPage('en', f.directory, f.group, f.boss, 'north', policy.id)
  expect(html).toContain('Department seats · Finance')
  expect(html).toContain('data-pick-kind="users" value="other"')
  expect(html).not.toContain('data-pick-kind="users" value="staff"')
  expect(html).not.toContain('data-seat-panel="policies"')
  expect(() => seatPage('en', f.directory, f.group, f.boss, 'north', randomUUID())).toThrow()
  expect(() => seatPage('en', f.directory, f.group, f.tokens.other!, 'north', policy.id)).toThrow()
})

it('filters actual directory reads using hidden identities, whitelist intersections and restrict-all precedence', async () => {
  const f = await fixture(), added = await f.office.createMember(f.boss, 'north', f.form({ otherDepartments: f.finance }))
  await f.rule({ targets: f.selector([], [f.engineering]) })
  expect(f.visibility.decision('north', 'other', 'staff').visible).toBe(false)
  expect(f.visibility.decision('north', 'other', added.user).visible).toBe(true)
  expect(f.directory.roster(f.tokens.other!, 'north').some(m => m.user === 'staff')).toBe(false)
  await f.rule({ kind: 'all', targets: f.selector(['other']), allowed: f.selector(['staff']) })
  expect(f.directory.roster(f.tokens.other!, 'north').map(m => m.user)).toEqual(['staff', 'other'])
  await expect(f.rule({ targets: f.selector(['foreign']) })).rejects.toMatchObject({ status: 403 })
  await expect(f.visibility.change(f.tokens.other!, 'north', {})).rejects.toMatchObject({ status: 403 })
})

it('imports mixed workbook outcomes, protects personal passwords, and returns redacted retry files', async () => {
  const f = await fixture(), service = new MemberWorkbooks(f.directory, f.group, 2_000_000)
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Members'); sheet.addRow([...memberWorkbookColumns])
  const row = (id: string, login: string, password = '') => [id, 'Imported person', f.engineering, f.finance, login, '', '', '', '', '', password]
  sheet.addRow(row('stable-id', 'imported')); sheet.addRow(row('invalid-id', 'bad login'))
  const file = Buffer.from(await book.xlsx.writeBuffer()).toString('base64'), requestId = randomUUID()
  const first = await service.import(f.boss, 'north', { file, requestId })
  expect(first.rows.map(r => r.ok)).toEqual([true, false])
  const retry = await service.import(f.boss, 'north', { file, requestId })
  expect(retry).toEqual(first)
  const exported = await service.export(f.boss, 'north', { kind: 'members', users: [first.rows[0]!.user] })
  const target = new ExcelJS.Workbook(); await target.xlsx.load(Uint8Array.from(Buffer.from(exported.file, 'base64')).buffer)
  expect(target.getWorksheet('Members')!.getRow(2).getCell(11).value).toBe('')
  sheet.getRow(2).getCell(2).value = 'Updated name'; sheet.getRow(2).getCell(4).value = ''; sheet.spliceRows(3, 1)
  const update = await service.import(f.boss, 'north', { file: Buffer.from(await book.xlsx.writeBuffer()).toString('base64'), requestId: randomUUID() })
  expect(update.rows[0]!.ok).toBe(true)
  expect(f.directory.enterprise().people.find(p => p.user === first.rows[0]!.user)).toMatchObject({ name: 'Updated name', otherDepartments: [] })
  sheet.getRow(2).getCell(1).value = 'staff'; sheet.getRow(2).getCell(5).value = 'staff'; sheet.getRow(2).getCell(11).value = 'Do-not-export-123!'
  const rejected = await service.import(f.boss, 'north', { file: Buffer.from(await book.xlsx.writeBuffer()).toString('base64'), requestId: randomUUID() })
  expect(rejected.rows[0]).toMatchObject({ ok: false, reason: '409' })
  const failures = await service.export(f.boss, 'north', { kind: 'failures', file: Buffer.from(await book.xlsx.writeBuffer()).toString('base64'), lines: [2] })
  await target.xlsx.load(Uint8Array.from(Buffer.from(failures.file, 'base64')).buffer)
  expect(target.getWorksheet('Members')!.getRow(2).getCell(11).text).toBe('')
  await expect(service.import(f.tokens.staff!, 'north', { file, requestId })).rejects.toMatchObject({ status: 403 })
})

it('retains successful batch writes on protected and foreign failures and replays only the original receipt', async () => {
  const f = await fixture(), service = new MemberBatch(f.directory, f.group), cmd = { requestId: randomUUID(), operation: 'disable', users: ['staff', 'protected', 'foreign'] }
  const first = await service.change(f.boss, 'north', cmd)
  expect(first.rows.map(r => r.ok)).toEqual([true, false, false])
  expect(await service.change(f.boss, 'north', cmd)).toEqual(first)
  expect(f.directory.enterprise().changes.filter(c => c.action === 'batch-member')).toHaveLength(1)
  await expect(service.change(f.tokens.other!, 'north', cmd)).rejects.toMatchObject({ status: 403 })
})

it('enforces module roles on direct HTTP requests and withdraws registered application permissions live', async () => {
  const f = await fixture(), pages = new WorkplaceConsolePages(f.directory.permissions)
  const unregister = pages.registerPermission({ id: 'app.reports.admin', title: { zh: '管理', en: 'Manage' }, module: { id: 'reports', zh: '报告应用', en: 'Reports' }, category: 'extension', scope: 'company' })
  const role = await f.roles.change(f.boss, 'north', { revision: f.directory.enterprise().revision, requestId: randomUUID(), command: { operation: 'save', name: 'Reader', description: '', permissions: ['seats.read', 'members.read', 'visibility.read', 'app.reports.admin'], distribute: false, users: ['manager'], scope: { kind: 'all' } } })
  expect(f.directory.permitsModule(f.tokens.manager!, 'north', 'app.reports.admin')).toBe(true)
  unregister(); expect(f.directory.permitsModule(f.tokens.manager!, 'north', 'app.reports.admin')).toBe(false)
  const server = await listen(f.directory, 0, 2_000_000, undefined, f.group, undefined, undefined, pages)
  onTestFinished(() => server.close())
  const response = await fetch(server.origin + '/api/seat-change', { method: 'POST', headers: { authorization: 'Bearer ' + f.tokens.manager! }, body: new URLSearchParams({ org: 'north', payload: JSON.stringify({ requestId: randomUUID(), revision: f.directory.enterprise().revision, operation: 'grant', users: ['staff'] }) }) })
  expect(response.status).toBe(403)
  await f.seat({ operation: 'grant', users: ['staff', 'other'] })
  const exportSeats = (users: string[]) => fetch(server.origin + '/api/seat-export', { method: 'POST', headers: { authorization: 'Bearer ' + f.boss }, body: new URLSearchParams({ org: 'north', payload: JSON.stringify({ users }) }) })
  const exported = await exportSeats(['staff'])
  expect(exported.status).toBe(200)
  const text = await exported.text()
  expect(text).toContain('staff')
  expect(text).not.toContain('other')
  expect((await exportSeats(['foreign'])).status).toBe(403)
  await f.roles.change(f.boss, 'north', { revision: f.directory.enterprise().revision, requestId: randomUUID(), command: { operation: 'remove', id: role.id, users: ['manager'], all: false } })
  expect(() => f.visibility.snapshot(f.tokens.manager!, 'north')).toThrow()
})

it('recovers the second durable write of a department move without duplicating its company receipt', async () => {
  const f = await fixture()
  await f.seat({ operation: 'policy', department: f.engineering, mode: 'automatic' })
  const command = { action: 'assign' as const, user: 'staff', department: f.finance, requestId: randomUUID() }
  const revision = f.group.hierarchy('north').revision
  f.fail(true)
  await expect(f.group.change(f.boss, 'north', revision, command)).rejects.toThrow('Disk unavailable')
  f.fail(false)
  await f.group.change(f.boss, 'north', revision, command)
  expect(f.group.departmentOf('north', 'staff')).toBe(f.finance)
  expect(f.directory.entitled('staff')).toBe(false)
  expect(f.group.audit(f.boss, 'north').directory.filter(row => row.requestId === command.requestId)).toHaveLength(1)
})

it('rejects inflated workbook contents even when compressed bytes fit the upload budget', async () => {
  const f = await fixture(), service = new MemberWorkbooks(f.directory, f.group, 20_000)
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Members')
  sheet.addRow([...memberWorkbookColumns])
  sheet.addRow(['large', 'a'.repeat(100_000), f.engineering])
  const bytes = Buffer.from(await book.xlsx.writeBuffer())
  expect(bytes.length).toBeLessThan(20_000)
  await expect(service.import(f.boss, 'north', { file: bytes.toString('base64'), requestId: randomUUID() }))
    .rejects.toMatchObject({ status: 400 })
  expect(f.directory.subjects()).toHaveLength(6)
})

it('limits model access to headquarters roles and removes dependent application permissions with their provider', async () => {
  const f = await fixture()
  const models = await WorkplaceModels.open('/tmp/dsh-a1-unused-' + randomUUID(), groupMapping.parse({
    name: 'Group', headquarters: 'north', administrators: ['manager'],
    companies: [{ org: 'north', name: 'North' }, { org: 'south', name: 'South' }],
  }))
  expect(models.canRead(f.directory, f.boss)).toBe(false)
  const role = await f.roles.change(f.boss, 'north', {
    revision: f.directory.enterprise().revision, requestId: randomUUID(),
    command: { operation: 'save', name: 'Model reader', description: '', distribute: false,
      permissions: ['models.read'], users: ['other'], scope: { kind: 'all' } },
  })
  expect(models.management(f.directory, f.tokens.other!).models).toEqual([])
  expect(models.canManage(f.directory, f.tokens.other!)).toBe(false)
  expect(models.canRead(f.directory, f.tokens.foreign!)).toBe(false)
  await f.roles.change(f.boss, 'north', {
    revision: f.directory.enterprise().revision, requestId: randomUUID(),
    command: { operation: 'remove', id: role.id, users: ['other'], all: false },
  })
  expect(() => models.management(f.directory, f.tokens.other!)).toThrow()
  const register = (id: string, requires?: string) => f.directory.permissions.register({
    id, title: { zh: '报告', en: 'Reports' }, module: { id: 'reports', zh: '报告', en: 'Reports' },
    category: 'extension', scope: 'company', ...(requires ? { requires } : {}),
  })
  const removeRead = register('app.reports.read')
  const removeWrite = register('app.reports.write', 'app.reports.read')
  expect(f.directory.permitsModule(f.boss, 'north', 'app.reports.write')).toBe(true)
  removeRead()
  expect(f.directory.permitsModule(f.boss, 'north', 'app.reports.write')).toBe(false)
  removeWrite()
})

it('records the keyless seat and visibility editors with localized controls and stable geometry hooks', async () => {
  const f = await fixture()
  await f.seat({ operation: 'policy', department: f.finance, mode: 'login' })
  const ledger = f.directory.enterprise(), policy = ledger.seats!.find(s => s.org === 'north')!.policies[0]!
  policy.at = '2026-11-29T00:00:00.000Z'
  await f.directory.saveEnterprise(ledger)
  const html = seatPage('zh', f.directory, f.group, f.boss, 'north') +
    seatPage('zh', f.directory, f.group, f.boss, 'north', policy.id) +
    visibilityPage('zh', f.directory, f.group, f.boss, 'north')
  const recorded = html.replaceAll(f.boss, 'recorded-session')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gu, 'recorded-id')
  await expect(recorded + '\n').toMatchFileSnapshot('./expected/administration-a1.html')
})
