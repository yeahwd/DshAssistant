/** Exercise private governance and migration against a stopped copy and an independently frozen source. */
import assert from 'node:assert/strict'
import {openTenantPage} from './tenant-navigation.mjs'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile, cp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { keys, digest, boot, prepare, objectServer } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root = await mkdtemp(join(tmpdir(), 'workplace-phase-three-')),
  source = join(root, 'source'),
  backup = join(root, 'backup'),
  target = join(root, 'target')
const tool = fileURLToPath(
  new URL('../../../../packages/bundle/workplace-server/operations/recovery.py', import.meta.url),
)
const recovery = (...args) => promisify(execFile)('python3', [tool, ...args])
const org = 'north',
  document = randomUUID(),
  department = randomUUID(),
  body = 'Review exercise ' + randomUUID()
const group = {
  name: 'Private group',
  headquarters: 'south',
  administrators: ['lee'],
  companies: [
    { org, name: 'North' },
    { org: 'south', name: 'South' },
  ],
  baseline: { models: [], connectors: [], maxActiveJobs: null, retentionDays: null },
}
process.env.DSH_WORKPLACE_GOVERNANCE = '1'
process.env.DSH_TEST_COLLAB = '1'
let app, store, browser
async function start(where) {
  process.env.DSH_WORKPLACE_GROUP_FILE = join(where, 'group.json')
  store = await objectServer(where)
  app = await boot(where, store.endpoint)
}
async function stop() {
  await browser?.close()
  browser = undefined
  await app?.close()
  app = undefined
  await store?.close()
  store = undefined
}
async function post(path, token, data = {}, status = 200) {
  const res = await fetch(app.identity + '/api/' + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: new URLSearchParams(data),
  })
  assert.equal(res.status, status, path + ' ' + (data.operation ?? ''))
  if (status === 404) {
    assert.equal(await res.text(), '')
    return
  }
  return res.json()
}
const login = async (user, status = 200) => (await post('login', '', { user, key: keys[user] }, status)).session
const command = (token, operation, fields = {}, status = 200) =>
  post('governance-command', token, { org, operation, ...fields }, status)
const library = async (path, token, data) => {
  const res = await fetch(app.origin + '/library/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    ...(data ? { body: JSON.stringify(data) } : {}),
  })
  assert.equal(res.status, 200, path)
  return res.json()
}
const change = (token, operation, fields = {}, status = 200) =>
  post('migration-change', token, { org, operation, ...fields }, status)
const load = async (p) => JSON.parse(await readFile(p, 'utf8'))
const save = (p, v) => writeFile(p, JSON.stringify(v), { mode: 0o600 })
const expire = (ms) => new Date(Date.now() + ms).toISOString()
try {
  if (process.env.DSH_TEST_OFFLINE === '1') {
    await assert.rejects(
      new Promise((resolve, reject) => {
        const socket = connect({ host: '192.0.2.1', port: 443 })
        socket.setTimeout(1500, () => socket.destroy(new Error('Expected explicit network denial')))
        socket.once('error', reject)
        socket.once('connect', () => {
          socket.destroy()
          resolve()
        })
      }),
      (error) => ['EPERM', 'EACCES'].includes(error.code),
    )
    console.log('PASS external TCP rejected by host network policy')
  }
  await prepare(source)
  const accounts = join(source, 'accounts.json'),
    members = await load(accounts)
  keys.departed = randomBytes(32).toString('hex')
  members.push({ user: 'departed', org, role: 'member', keyDigest: digest(keys.departed) })
  keys.southern = randomBytes(32).toString('hex')
  members.push({ user: 'southern', org: 'south', role: 'member', keyDigest: digest(keys.southern) })
  await save(accounts, members)
  await save(join(source, 'group.json'), group)
  const db = new DatabaseSync(join(source, 'home/workplace.sqlite'))
  db.exec(
    'CREATE TABLE units(name TEXT PRIMARY KEY,version INTEGER NOT NULL) STRICT; CREATE TABLE u_workplace_group_console_companies(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT',
  )
  db.prepare('INSERT INTO units VALUES(?,?)').run('workplace_group_console', 1)
  db.prepare('INSERT INTO u_workplace_group_console_companies VALUES(?,?)').run(
    org,
    JSON.stringify({
      revision: 1,
      departments: [{ id: department, name: '试点部门' }],
      assignments: [{ user: 'sam', department, generation: 0 }],
      history: [],
      releases: [],
    }),
  )
  db.close()
  await start(source)
  let hq = await login('lee'),
    admin = await login('ada'),
    sam = await login('sam')
  assert.ok(await login('departed'))
  await post('group-change', hq, { org: 'south', revision: '0', action: 'department', name: '南区试点' })
  const southDepartment = (await post('group-directory', hq, { org: 'south' })).departments[0].id
  await post('group-change', hq, {
    org: 'south',
    revision: '1',
    action: 'assign',
    department: southDepartment,
    user: 'southern',
  })
  let state = await post('group-directory', admin, { org })
  async function edit(action, fields) {
    await post('group-change', action === 'approve' ? hq : admin, {
      org,
      revision: String(state.revision),
      action,
      ...fields,
    })
    state = await post('group-directory', admin, { org })
  }
  await edit('department', { name: '下级部门', parentId: department })
  await post('model-config', hq, {
    modelRevision: '0',
    operation: 'save',
    modelId: 'pilot-model',
    name: 'Pilot',
    upstream: 'private',
    base: 'http://127.0.0.1:1/v1',
    apiKey: 'fixture',
    contextWindow: '4000',
    maxTokens: '128',
    published: 'on',
  })
  await post('model-policy', hq, { org, revision: '0', modelId: 'pilot-model', operation: 'grant' })
  const upload = await fetch(app.origin + '/objects/' + document, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + sam, 'content-type': 'application/octet-stream' },
    body,
  })
  assert.equal(upload.status, 200)
  await library('share', sam, { id: document, name: 'Private.md' })
  await command(admin, 'read', { id: randomUUID() }, 403)
  await command(sam, 'consent', { reader: 'ada', document, expires: expire(600000) })
  let [{ id: grant }] = await post('governance-permits', admin, { org })
  await command(admin, 'read', { id: grant }, 403)
  await library('permission', sam, { owner: 'sam', scope: document, user: 'ada', role: 'viewer' })
  const invite = (await library('index', admin)).invites[0].invite
  await library('accept', admin, { invite })
  assert.equal((await command(admin, 'read', { id: grant })).value, body)
  await command(sam, 'withdraw', { id: grant })
  await command(admin, 'read', { id: grant }, 403)
  await edit('submit', { department, owner: 'sam', document, title: 'Pilot assistant', version: '1' })
  await edit('approve', { id: state.releases[0].id })
  const issue = await command(admin, 'issue', { name: 'reporter', expires: expire(600000) })
  const diagnostic = (key, company = org, code = 200) => post('service-diagnostics', key, { org: company }, code)
  const diag = await diagnostic(issue.value)
  assert.ok(diag.some((r) => r.provider === 'library' && r.records === 1))
  await diagnostic(issue.value, 'south', 401)
  await post('group-directory', issue.value, { org }, 401)
  const account = (await post('governance-audit', admin, { org })).services.find((r) => r.name === 'reporter')
  const rotated = await command(admin, 'rotate', { id: account.id })
  await diagnostic(issue.value, org, 401)
  await diagnostic(rotated.value)
  await command(admin, 'disable', { id: account.id })
  await diagnostic(rotated.value, org, 401)
  const shortExpiry = expire(1200),
    short = await command(admin, 'issue', { name: 'expiring', expires: shortExpiry })
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, Date.parse(shortExpiry) - Date.now()) + 25))
  await diagnostic(short.value, org, 401)
  await post('governance-audit', sam, { org }, 403)
  const restoreService = await command(admin, 'issue', { name: 'restore-check', expires: expire(600000) })
  const restoreId = (await post('governance-audit', admin, { org })).services.find((r) => r.name === 'restore-check').id
  await command(sam, 'consent', { reader: 'ada', document, expires: expire(600000) })
  const restorePermit = (await post('governance-permits', admin, { org }))[0].id
  const audit = await post('audit-download', admin, { org })
  assert.ok(
    audit.governance.some((r) => r.action === 'read') && audit.governance.some((r) => r.action === 'audit-export'),
  )
  assert.ok(audit.receipt && !JSON.stringify(audit).includes(body) && !JSON.stringify(audit).includes(issue.value))
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(app.identity + '/?lang=zh')
  await page.locator('[name=user]').fill('ada')
  await page.locator('[name=key]').fill(keys.ada)
  await page.locator('form[action="/login"] button').click()
  await openTenantPage(page,'operations')
  await page.getByRole('heading', { name: '开放平台 · 服务账号' }).waitFor()
  await page.getByRole('heading', { name: '试点迁移与恢复' }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (process.env.DSH_GROUP_CAPTURE)
    await page.screenshot({ path: join(process.env.DSH_GROUP_CAPTURE, 'phase-three-operations.png'), fullPage: true })
  await assert.rejects(recovery('backup', source, backup), /File exists/)
  await stop()
  const sha = (await recovery('backup', source, backup)).stdout.trim()
  await start(source)
  hq = await login('lee')
  await command(await login('ada'), 'disable', { id: restoreId })
  await command(await login('sam'), 'withdraw', { id: restorePermit })
  const departedLogin = await login('departed')
  const departure = await post('enterprise-preview', hq, { org, operation: 'revoke', target: 'departed' })
  assert.equal(departure.departure.sessions, 1)
  await post('enterprise-apply', hq, {
    org,
    operation: 'revoke',
    target: 'departed',
    review: departure.review,
    reason: 'Employee departure',
  })
  await post('my-assistants', departedLogin, { org }, 401)
  const base = await post('migration-baseline', hq, { org })
  const south = await post('migration-baseline', hq, { org: 'south' })
  assert.ok(
    (await post('governance-audit', hq, { org })).events.some(
      (row) => row.action === 'migration-export' && row.actor === 'lee',
    ),
  )
  assert.ok(base.rows['assistant/sam/' + state.releases[0].id] && base.rows['model/sam/pilot-model'])
  const reference = join(root, 'frozen.json')
  await save(reference, [base, south])
  await stop()
  const restore = (to, checksum) =>
    recovery('restore', backup, to, '--sha256', checksum, '--controller', 'lee', '--baseline', reference)
  await assert.rejects(restore(target, '0'.repeat(64)), /checksum mismatch/)
  const original = await readFile(join(backup, 'accounts.json'))
  await writeFile(join(backup, 'accounts.json'), '[]')
  await assert.rejects(restore(target, sha), /content differs/)
  await writeFile(join(backup, 'accounts.json'), original)
  await restore(target, sha)
  await cp(join(source, 'home/profiles'), join(target, 'home/profiles'), { recursive: true, verbatimSymlinks: true })
  await cp(join(source, 'observer.yml'), join(target, 'observer.yml'))
  await start(target)
  hq = await login('lee')
  await login('ada', 403)
  await login('sam', 403)
  const before = await post('migration-check', hq, { org })
  assert.ok(before.changed.includes('employee/departed') && !before.historyMatches)
  await change(hq, 'pilot', { department }, 409)
  await change(hq, 'replay')
  await change(hq, 'replay')
  const equal = await post('migration-check', hq, { org })
  assert.deepEqual([equal.added, equal.changed, equal.removed], [[], [], []])
  assert.ok(equal.historyMatches)
  await change(hq, 'company', {}, 409)
  await post('group-change', hq, { org, revision: String(state.revision), action: 'assign', department, user: 'ada' })
  assert.ok((await post('migration-check', hq, { org })).changed.includes('employee/ada'))
  await change(hq, 'pilot', { department }, 409)
  await post('group-change', hq, {
    org,
    revision: String(state.revision + 1),
    action: 'assign',
    department: '',
    user: 'ada',
  })
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const control = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  control.setDefaultTimeout(10000)
  await control.goto(app.identity + '/?lang=zh')
  await control.locator('[name=user]').fill('lee')
  await control.locator('[name=key]').fill(keys.lee)
  await control.locator('form[action="/login"] button').click()
  const switcher = control
    .locator('form')
    .filter({ has: control.locator('select[name=org]') })
    .first()
  await switcher.locator('select[name=org]').selectOption(org)
  await switcher.getByRole('button').click()
  await openTenantPage(control,'operations')
  const waveForm = control
    .locator('form[action="/migration-change"]')
    .filter({ has: control.locator('input[value="pilot"]') })
  await waveForm.locator('select[name=department]').selectOption(department)
  await waveForm.getByRole('button').click()
  await control.getByText('部门试点', { exact: true }).waitFor()
  if (process.env.DSH_GROUP_CAPTURE)
    await control.screenshot({ path: join(process.env.DSH_GROUP_CAPTURE, 'phase-three-pilot.png'), fullPage: true })
  sam = await login('sam')
  await login('ada', 403)
  await login('departed', 401)
  assert.equal((await post('my-assistants', sam, { org }))[0].id, state.releases[0].id)
  assert.equal((await post('migration-check', hq, { org: 'south' })).stage, 'closed')
  await change(hq, 'company')
  admin = await login('ada')
  assert.ok(await post('group-directory', admin, { org }))
  await diagnostic(restoreService.value, org, 401)
  await command(admin, 'read', { id: restorePermit }, 403)
  await login('departed', 401)
  await login('southern', 403)
  await change(hq, 'pilot', { org: 'south', department: southDepartment })
  assert.ok(await login('southern'))
  await change(hq, 'company', { org: 'south' })
  await change(hq, 'pause')
  await post('my-assistants', sam, { org }, 401)
  await login('ada', 403)
  assert.ok(await login('southern'))
  await stop()
  await start(target)
  await login('sam', 403)
  await login('departed', 401)
  await stop()
  await save(reference, [south, base])
  process.env.DSH_WORKPLACE_GROUP_FILE = join(target, 'group.json')
  store = await objectServer(target)
  await (await boot(target, store.endpoint, /Migration baseline checksum mismatch/)).close()
  await save(join(target, 'group.json'), group)
  await (await boot(target, store.endpoint, /Restored workplace requires its matching migration configuration/)).close()
  await stop()
  await save(join(source, 'group.json'), { ...group, governance: false })
  await start(source)
  admin = await login('ada')
  assert.ok(await post('group-directory', admin, { org }))
  await post('governance-command', admin, { org, operation: 'issue' }, 404)
  await post('migration-baseline', admin, { org }, 404)
  console.log(
    'PASS U07 service issue, rotation, expiry, revoke, tenant isolation, disclosure consent and ACL, audited export, responsive Edge, stopped backup and digest verification',
  )
  console.log(
    'PASS U08 legacy tree and authorization copy, denied admission, independent baseline, repeatable revocation replay, widening blocked, pilot, company cutover, pause and restart',
  )
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
