/** Exercise the governed workplace profile against independent OIDC, Docker, S3 and SQLite services. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { addGovernanceConnector, boot, bucket, keys, objectServer, prepare, query } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { issuer } from './governance-issuer.mjs'

const root = await mkdtemp(join(tmpdir(), 'dsh-governance-'))
const capture = process.env.DSH_TEST_GOVERNANCE_EVIDENCE
const object = randomUUID(), keep = randomUUID()
let idp, app, browser, s3
const auth = token => ({ authorization: 'Bearer ' + token })
const pass = s => console.log('PASS ' + s)
function post(path, token, fields) {
  return fetch(app.identity + '/api/' + path, { method: 'POST', headers: auth(token), body: new URLSearchParams(fields) })
}
async function start(dataRoot = root) {
  app = await boot(dataRoot, s3.endpoint, undefined, 'workplace-worker', undefined, undefined, 300)
  if (process.env.DSH_TEST_WORKER_ENTRY) await app.checkWorkerEntry()
  if (process.env.DSH_TEST_PUBLICATION_ENTRY) await app.checkObjectEntry()
  await idp.register(app.identity + '/sso/callback')
}
async function login(user, refused = false) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1000, height: 800 } })
  const page = await context.newPage()
  await page.goto(app.identity)
  await page.getByRole('link', { name: '使用组织账号登录' }).click()
  await page.locator('[name=login]').fill(user)
  await page.locator('[name=password]').fill(idp.users.get(user))
  await page.getByRole('button').click()
  if (refused) { await page.getByText('请重新登录后继续。').waitFor(); return }
  const token = await page.locator('input[name=session]').first().getAttribute('value')
  assert.match(token, /^[a-f0-9]{64}$/u)
  return { page, token }
}
async function put(token, id) {
  const response = await fetch(app.origin + '/objects/' + id, {
    method: 'PUT', headers: { ...auth(token), 'content-type': 'application/octet-stream' }, body: 'reviewed content',
  })
  assert.equal(response.status, 200)
}
async function job(token, id, method = 'PUT') {
  return fetch(app.jobs + '/jobs/' + id, { method, headers: { ...auth(token), 'content-type': 'application/json' },
    ...(method === 'PUT' ? { body: JSON.stringify({ text: 'count these words', delaySeconds: 8 }) } : {}) })
}
try {
  process.env.DSH_TEST_COLLAB = '1'
  process.env.DSH_WORKPLACE_GOVERNANCE = '1'
  idp = await issuer(process.env.DSH_TEST_OIDC_PROVIDER)
  process.env.DSH_WORKPLACE_OIDC_FILE = join(root, 'oidc.json')
  await writeFile(process.env.DSH_WORKPLACE_OIDC_FILE, JSON.stringify({ issuer: idp.origin, clientId: 'workplace', loginTimeoutMs: 60000,
    subjects: [...idp.users.keys()].map(user => ({ sub: user, user })) }), { mode: 0o600 })
  await prepare(root, process.env.DSH_TEST_WORKER_BUNDLE ?? fileURLToPath(new URL('../../../../packages/bundle/workplace-worker', import.meta.url)))
  await addGovernanceConnector(root)
  const receipt = join(root, 'connector-dispatch')
  await writeFile(join(root, 'worker.json'), JSON.stringify({ provider: 'docker', socketPath: process.env.DSH_TEST_WORKER_SOCKET,
    image: process.env.DSH_TEST_WORKER_IMAGE, port: 0, pollMs: 120, leaseMs: 30000, timeoutMs: 8000, maxPending: 12,
    maxBodyBytes: 65536, maxDelaySeconds: 60, memoryBytes: 33554432, nanoCpus: 250000000, pidsLimit: 24, workspaceBytes: 1048576 }))
  s3 = await objectServer(root)
  await start()
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const admin = await login('ada'), member = await login('sam'), other = await login('lee')
  assert.equal((await post('login', '', { user: 'ada', key: keys.ada })).status, 401)
  await admin.page.getByRole('button', { name:'模型与连接器', exact:true }).click()
  const controls = admin.page.locator('form[action="/set-policy"]')
  await controls.locator('[name=models]').fill('library-test text')
  await controls.locator('[name=connectors]').fill('mail')
  await controls.locator('[name=maxActiveJobs]').fill('1')
  await controls.locator('[name=retentionDays]').fill('1')
  const [saved] = await Promise.all([
    admin.page.waitForResponse(response => new URL(response.url()).pathname === '/set-policy'),
    controls.getByRole('button').click(),
  ])
  assert.equal(saved.status(), 200, 'save policy from the SSO account page')
  await admin.page.getByText(/版本 1 · 已应用/).waitFor()
  if (capture) await admin.page.screenshot({ path: join(capture, 'admin.png'), fullPage: true })
  assert.equal(await member.page.getByRole('heading', { name: '组织策略' }).count(), 0)
  if (capture) await member.page.screenshot({ path: join(capture, 'member.png'), fullPage: true })
  const fields = { org: 'north', revision: '1', connectors: 'mail', models: 'library-test text', maxActiveJobs: '1', retentionDays: '1' }
  assert.equal((await post('set-policy', member.token, fields)).status, 403)
  assert.equal((await post('policy', other.token, { org: 'north' })).status, 403)
  assert.equal((await post('set-policy', admin.token, { ...fields, revision: '0' })).status, 409)
  assert.equal((await post('demote', admin.token, { org: 'north', target: 'ada' })).status, 409)
  assert.equal((await post('promote', admin.token, { org: 'north', target: 'sam' })).status, 200)
  assert.equal((await post('policy', member.token, { org: 'north' })).status, 200)
  assert.equal((await post('demote', admin.token, { org: 'north', target: 'sam' })).status, 200)
  assert.equal((await post('policy', member.token, { org: 'north' })).status, 403)
  pass('Independent OpenID Provider, administrator and member browser views, live roles, cross-organization refusal and stale policy')
  const tool = () => app.teamAgent({ token: member.token, agent: 'governance-test-session', name: 'connector__mail__read', args: {},
    prompt: 'Read the test inbox once.' })
  assert.equal((await tool()).failed, false)
  assert.equal(await readFile(receipt, 'utf8'), 'read\n')
  assert.equal((await post('set-policy', admin.token, { ...fields, connectors: '' })).status, 200)
  assert.equal((await tool()).failed, true)
  assert.equal(await readFile(receipt, 'utf8'), 'read\n')
  assert.equal((await post('set-policy', admin.token, { ...fields, revision: '2', models: '' })).status, 200)
  await assert.rejects(tool, /Agent did not execute the requested tool/u)
  assert.equal(await readFile(receipt, 'utf8'), 'read\n')
  pass('Bound Agent succeeds, then the same Session receives connector and model denials; direct read refused; provider count remains one')
  await put(member.token, object)
  await put(other.token, keep)
  const shared = await fetch(app.origin + '/library/share', { method: 'POST', headers: { ...auth(member.token), 'content-type': 'application/json' },
    body: JSON.stringify({ id: object, name: 'Review.md' }) })
  assert.equal(shared.status, 200)
  const id = randomUUID()
  assert.equal((await job(member.token, id)).status, 200)
  assert.equal((await job(admin.token, randomUUID())).status, 429)
  let state
  for (let i = 0; i < 80; i++) { state = await (await job(member.token, id, 'GET')).json(); if (state.state === 'running') break; await delay(100) }
  assert.equal(state.state, 'running')
  assert.equal((await post('set-policy', admin.token, { ...fields, revision: '3', maxActiveJobs: '0' })).status, 200)
  for (let i = 0; i < 100; i++) { state = await (await job(member.token, id, 'GET')).json(); if (state.state === 'cancelled') break; await delay(100) }
  assert.equal(state.state, 'cancelled')
  assert.equal((await job(member.token, randomUUID())).status, 429)
  pass('Real worker reaches running, enforces organization-wide concurrent quota across owners and cancels work after a live policy change')
  assert.equal((await post('revoke', admin.token, { org: 'north', target: 'sam' })).status, 200)
  assert.equal((await job(member.token, id, 'GET')).status, 401)
  await login('sam', true)
  const audit = await (await post('policy', admin.token, { org: 'north' })).json()
  assert.deepEqual(audit.history.map(r => r.result), ['applied', 'denied', 'conflict', 'applied', 'applied', 'applied'])
  for (const row of audit.history) assert.deepEqual(Object.keys(row).sort(), ['actor','org','result','revision','time'])
  const auditSearch = await (await post('audit-search', admin.token, { org: 'north', actor: 'sam', result: 'denied' })).json()
  assert.deepEqual(auditSearch.policy.map(event => event.actor), ['sam'])
  assert.deepEqual(auditSearch.membership, [])
  pass('Revocation ends an existing session and refuses fresh SSO; scoped policy audit records actor and outcome only')
  await app.close(); app = undefined
  const file = join(root, 'home/workplace.sqlite')
  const db = new DatabaseSync(file)
  try {
    const changed = db.prepare("UPDATE u_workplace_objects_objects SET value=json_set(value,'$.createdAt',1) WHERE key IN (?,?)").run('north/' + object, 'south/' + keep)
    assert.equal(changed.changes, 2)
  } finally { db.close() }
  const keysBefore = await readdir(join(root, 'objects', bucket), { recursive: true })
  assert.ok(keysBefore.some(k => k.endsWith('/' + object)))
  assert.equal(query(root, 'SELECT value FROM u_workplace_collaboration_documents').length, 1)
  await start()
  assert.equal((await post('self', admin.token, {})).status, 401)
  const renewed = await login('ada')
  assert.equal((await (await post('policy', renewed.token, { org: 'north' })).json()).policy.revision, 4)
  const remaining = await readdir(join(root, 'objects', bucket), { recursive: true })
  assert.ok(!remaining.some(k => k.endsWith('/' + object)))
  assert.ok(remaining.some(k => k.endsWith('/' + keep)))
  assert.equal(query(root, 'SELECT value FROM u_workplace_collaboration_documents').length, 0)
  const retired = JSON.parse(query(root, 'SELECT value FROM u_workplace_objects_objects WHERE key=?', 'north/' + object)[0].value)
  assert.equal(retired.state, 'deleted'); assert.equal(retired.retention, true); assert.equal(retired.bytes, undefined)
  pass('Restart preserves policy and revocation, removes aged north object from S3, SQLite content and library index, and keeps equally old south object')
  const south = await login('lee')
  assert.equal((await post('set-policy', south.token, { ...fields, org: 'south', revision: '0' })).status, 200)
  for (let i = 0; i < 100; i++) {
    const paths = await readdir(join(root, 'objects', bucket), { recursive: true })
    if (!paths.some(k => k.endsWith('/' + keep))) break
    await delay(100)
  }
  const afterSweep = await readdir(join(root, 'objects', bucket), { recursive: true })
  assert.ok(!afterSweep.some(k => k.endsWith('/' + keep)))
  assert.equal(JSON.parse(query(root, 'SELECT value FROM u_workplace_objects_objects WHERE key=?', 'south/' + keep)[0].value).state, 'deleted')
  pass('New retention policy clears an aged object from S3 and SQLite while the deployment remains online')
  await app.close(); app = undefined
  await s3.close(); s3 = undefined
  const restored = join(root, 'recovery-copy')
  for (const name of ['home', 'objects', 'observer.yml', 'worker.json', 'accounts.json']) {
    await cp(join(root, name), join(restored, name), { recursive: true })
  }
  s3 = await objectServer(restored)
  await start(restored)
  const recovered = await login('ada')
  await login('sam', true)
  assert.equal((await (await post('policy', recovered.token, { org: 'north' })).json()).policy.revision, 4)
  assert.equal(query(restored, 'SELECT value FROM u_workplace_collaboration_documents').length, 0)
  assert.equal((await readdir(join(restored, 'objects', bucket), { recursive: true })).some(k => k.endsWith('/' + object)), false)
  pass('Stopped backup restored into a second profile home and object service; expired content, policy revision and revocation verified')
} finally {
  try { await browser?.close(); await app?.close() } finally {
    try { await s3?.close(); await idp?.close() } finally { await rm(root, { recursive: true, force: true }) }
  }
}
