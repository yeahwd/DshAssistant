/** Exercise employee handover and real OAuth adapter HTTP withdrawals using isolated accounts and a local issuer. */
import assert from 'node:assert/strict'
import {openTenantPage} from './tenant-navigation.mjs'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { prepare, boot, objectServer, keys, digest } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
const root = await mkdtemp(join(tmpdir(), 'workplace-departure-')),
  org = 'north',
  secret = () => randomBytes(32).toString('hex')
const grants = new Map(),
  hits = [],
  corp = randomUUID(),
  privateId = randomUUID(),
  body = 'Corporate edit ' + randomUUID()
let mode = 'hold',
  release,
  browser,
  store,
  app
const authority = createServer(async (req, res) => {
  let data = ''
  for await (const chunk of req) data += chunk
  const token = new URLSearchParams(data).get('token'),
    id = req.url.slice(1)
  if (
    req.method !== 'POST' ||
    !grants.has(id) ||
    ![grants.get(id).token, grants.get(id).refreshToken].includes(token)
  ) {
    res.writeHead(400).end()
    return
  }
  const reference = 'test-' + (hits.length + 1)
  hits.push({ id, reference })
  if (id === 'mail' && mode === 'hold') {
    await new Promise((resolve) => {
      release = resolve
    })
    res.writeHead(429).end()
    return
  }
  if (id === 'rotated') {
    res.writeHead(429).end()
    return
  }
  if (id === 'ambiguous') {
    req.socket.destroy()
    return
  }
  res.writeHead(200, { 'x-request-id': reference }).end()
})
const save = (name, data) => writeFile(join(root, name), JSON.stringify(data), { mode: 0o600 })
async function post(action, token, fields = {}, status = 200) {
  const res = await fetch(app.identity + '/api/' + action, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: new URLSearchParams(fields),
  })
  assert.equal(res.status, status, action + ' ' + (fields.operation ?? ''))
  return res.json()
}
const login = async (user, status = 200) => (await post('login', '', { user, key: keys[user] }, status)).session
async function library(path, token, fields, status = 200) {
  if (path === 'document') {
    path += '?' + new URLSearchParams(fields)
    fields = undefined
  }
  const response = await fetch(app.origin + '/library/' + path, {
    method: fields ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    ...(fields ? { body: JSON.stringify(fields) } : {}),
  })
  assert.equal(response.status, status, 'library ' + path)
  return response.json()
}
async function check(predicate, label) {
  const deadline = Date.now() + 15000
  do {
    const value = await predicate()
    if (value) return value
    await delay(45)
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for ' + label)
}
async function close() {
  await browser?.close()
  browser = undefined
  await app?.close()
  app = undefined
  await store?.close()
  store = undefined
}
async function start() {
  store = await objectServer(root)
  app = await boot(root, store.endpoint)
}
async function managerPage() {
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(app.identity + '/?lang=zh')
  await page.locator('[name=user]').fill('backup')
  await page.locator('[name=key]').fill(keys.backup)
  await page.locator('form[action="/login"] button').click()
  return page
}
try {
  authority.listen(0, '127.0.0.1')
  await once(authority, 'listening')
  const origin = 'http://127.0.0.1:' + authority.address().port
  process.env.DSH_TEST_COLLAB = '1'
  process.env.DSH_WORKPLACE_GOVERNANCE = '1'
  process.env.DSH_WORKPLACE_GROUP_FILE = join(root, 'group.json')
  await prepare(root)
  const accounts = JSON.parse(await readFile(join(root, 'accounts.json'), 'utf8'))
  for (const [user, company, role] of [
    ['backup', 'north', 'admin'],
    ['east', 'south', 'member'],
  ]) {
    keys[user] = secret()
    accounts.push({ user, org: company, role, keyDigest: digest(keys[user]) })
  }
  await save('accounts.json', accounts)
  const binding = (user, id, account = id) => ({ org, user, generation: 0, connector: id, action: 'read', account })
  await save('group.json', {
    name: '企业交接验收',
    headquarters: 'south',
    administrators: ['lee'],
    companies: [
      { org, name: '分公司' },
      { org: 'south', name: '总部' },
    ],
    connectorBindings: [
      binding('ada', 'mail'),
      { ...binding('ada', 'mail'), action: 'inspect' },
      binding('ada', 'shared'),
      binding('sam', 'shared'),
      binding('ada', 'ambiguous'),
      binding('ada', 'rotated'),
      binding('ada', 'changed', 'previous'),
    ],
  })
  const connections = ['mail', 'shared', 'ambiguous', 'rotated', 'changed'].map((id) => ({
    id,
    title: id,
    issuer: origin,
    authorizationEndpoint: origin + '/authorize',
    tokenEndpoint: origin + '/token',
    revocationEndpoint: origin + '/' + id,
    userInfoEndpoint: origin + '/user',
    apiOrigin: origin,
    clientId: 'test',
    scopes: ['read'],
    accountIdField: 'id',
    accountLabelField: 'label',
    actions: [],
  }))
  for (const { id } of connections)
    grants.set(id, {
      issuer: origin,
      clientId: 'test',
      accountId: id,
      label: id,
      version: 1,
      scopes: ['read'],
      token: secret(),
      refreshToken: secret(),
    })
  await save(
    'grants.json',
    Array.from(grants, ([id, grant]) => ({ id, grant })),
  )
  const overlay = JSON.parse(await readFile(join(root, 'observer.yml'), 'utf8'))
  overlay.push({
    insert: [
      {
        id: 'departure-callback',
        required: true,
        name: new URL('../../../../packages/host/webserver/lib/index.js', import.meta.url).href,
        config: { host: '127.0.0.1', port: 0 },
      },
      {
        id: 'departure-oauth',
        required: true,
        name: new URL('../../../../packages/connector/connector-oauth/lib/index.js', import.meta.url).href,
        config: {
          connections,
          allowLoopbackHttp: true,
          requestTimeoutMs: 20000,
          attemptTimeoutMs: 30000,
          maxResponseBytes: 4096,
        },
      },
      {
        id: 'departure-seed',
        required: true,
        name: new URL('../../../cli/tests/profiles/workplace/departure-grants.mjs', import.meta.url).href,
        config: { input: join(root, 'grants.json'), marker: join(root, 'seeded') },
      },
    ],
  })
  await save('observer.yml', overlay)
  await start()
  let hq = await login('lee'),
    ada = await login('ada'),
    sam = await login('sam'),
    backup = await login('backup')
  for (const [id, text] of [
    [corp, body],
    [privateId, 'Personal control'],
  ]) {
    assert.equal(
      (
        await fetch(app.origin + '/objects/' + id, {
          method: 'PUT',
          headers: { authorization: 'Bearer ' + ada, 'content-type': 'application/octet-stream' },
          body: text,
        })
      ).status,
      200,
    )
    await library('share', ada, { id, name: id === corp ? '采购制度.md' : '个人草稿.md' })
  }
  await post('company-document', sam, { org, document: corp }, 403)
  await post('company-document', ada, { org, document: corp })
  await post('group-change', ada, { org, revision: '0', action: 'department', name: '采购' })
  const department = (await post('group-directory', ada, { org })).departments[0].id
  await post('group-change', ada, { org, revision: '1', action: 'assign', user: 'sam', department })
  await post('group-change', ada, {
    org,
    revision: '2',
    action: 'submit',
    title: '采购助手',
    version: '1',
    department,
    owner: 'ada',
    document: corp,
  })
  const assistant = (await post('group-directory', ada, { org })).releases[0].id
  await post('group-change', hq, { org, revision: '3', action: 'approve', id: assistant })
  await post('revoke', hq, { org, target: 'ada' }, 409)
  const intent = { org, target: 'ada', operation: 'revoke' },
    reason = '员工离职交接'
  const missing = await post('enterprise-preview', backup, intent)
  await post('enterprise-apply', backup, { ...intent, reason, review: missing.review }, 400)
  for (const successor of ['east', 'ada'])
    await post('enterprise-preview', backup, { ...intent, successor }, successor === 'ada' ? 400 : 403)
  const scoped = { ...intent, successor: 'sam' },
    preview = await post('enterprise-preview', backup, scoped)
  assert.deepEqual(preview.departure.assets.map((a) => a.id).sort(), [assistant, corp].sort())
  assert.ok(!JSON.stringify(preview).includes(privateId))
  const form = { ...scoped, reason, review: preview.review }
  const reviewPage = await managerPage()
  await openTenantPage(reviewPage,'roles')
  await reviewPage.getByRole('button',{name:'成员资格与权限',exact:true}).click()
  const member = reviewPage
    .locator('form[action="/console"]')
    .filter({ has: reviewPage.locator('select[name="target"]') })
  await member.getByRole('combobox').selectOption('ada')
  await member.getByRole('button').click()
  const departureForm = reviewPage
    .locator('form[action="/enterprise-preview"]')
    .filter({ has: reviewPage.locator('select[name="successor"]') })
  await departureForm.getByRole('combobox').selectOption('sam')
  await departureForm.getByRole('button').click()
  const confirm = reviewPage.locator('form[action="/enterprise-apply"]')
  assert.equal(await confirm.locator('input[name="review"]').inputValue(), preview.review)
  await reviewPage.getByText('采购制度.md', { exact: true }).first().waitFor()
  assert.equal(await reviewPage.getByText('个人草稿.md', { exact: true }).count(), 0)
  await confirm.locator('input[name="reason"]').fill(reason)
  if (process.env.DSH_GROUP_CAPTURE)
    await confirm.locator('..').screenshot({ path: join(process.env.DSH_GROUP_CAPTURE, 'departure-preview.png') })
  await confirm.getByRole('button').click()
  const { id } = await post('enterprise-apply', backup, form)
  await reviewPage.getByText(id, { exact: true }).first().waitFor()
  assert.equal((await post('enterprise-apply', backup, form)).id, id)
  const records = async (token) => (await post('departure-receipts', token, { org })).find((r) => r.id === id)
  const stage = async (token, name) => (await records(token)).jobs.find((j) => j.connector === name)
  await check(async () => {
    const j = await stage(backup, 'mail')
    assert.ok(['pending', 'sending'].includes(j.status), 'mail withdrawal: ' + JSON.stringify(j))
    return !!release
  }, 'provider receiving withdrawal')
  await post('my-assistants', ada, { org }, 401)
  await login('ada', 401)
  const assets = await post('company-assets', sam, { org })
  assert.ok(assets.some((a) => a.id === corp && a.custodian === 'sam'))
  const doc = await library('document', sam, { owner: 'ada', id: corp })
  assert.equal(doc.role, 'owner')
  assert.equal(doc.versions[0].text, body)
  const signed = await fetch(app.origin + '/objects/' + corp + '/link', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + sam },
  })
  assert.equal(signed.status, 200)
  const download = await fetch(app.origin + (await signed.json()).path, { headers: { authorization: 'Bearer ' + sam } })
  assert.equal(await download.text(), body)
  await library('edit', sam, {
    kind: 'publish',
    base: 0,
    id: corp,
    owner: 'ada',
    op: randomUUID(),
    text: body + ' updated',
  })
  assert.deepEqual(
    (await library('document', sam, { id: corp, owner: 'ada' })).versions.map((v) => v.text),
    [body, body + ' updated'],
  )
  await library('permission', sam, { owner: 'ada', scope: corp, user: 'backup', role: 'viewer' })
  const invite = (await library('index', backup)).invites[0].invite
  await library('accept', backup, { invite })
  await library('document', sam, { owner: 'ada', id: privateId }, 404)
  assert.equal((await stage(backup, 'mail')).status, 'sending')
  for (const token of [sam, await login('east')]) await post('departure-receipts', token, { org }, 403)
  assert.equal((await stage(backup, 'shared')).status, 'shared')
  assert.equal((await stage(backup, 'changed')).status, 'unverified')
  mode = 'ok'
  release()
  await check(async () => (await stage(backup, 'mail')).status === 'failed', 'rate-limit receipt')
  await check(async () => (await stage(backup, 'ambiguous')).status === 'unknown', 'unknown external outcome')
  assert.equal(hits.filter((h) => h.id === 'shared' || h.id === 'changed').length, 0)
  await check(async () => (await stage(backup, 'rotated')).status === 'failed', 'old grant refused')
  await close()
  await save('grants.json', [
    { id: 'rotated', grant: { ...grants.get('rotated'), token: secret(), refreshToken: secret() }, replace: true },
  ])
  await start()
  hq = await login('lee')
  sam = await login('sam')
  backup = await login('backup')
  const oldGrant = await stage(backup, 'rotated'),
    staleGrant = { org, id, job: oldGrant.id, attempt: oldGrant.attempts[0].id }
  const competing = await Promise.all(
    [1, 2].map(() =>
      fetch(app.identity + '/api/departure-retry', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + backup },
        body: new URLSearchParams(staleGrant),
      }),
    ),
  )
  assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409])
  await check(async () => (await stage(backup, 'rotated')).status === 'unverified', 'rotated credential protected')
  assert.equal(hits.filter((h) => h.id === 'rotated').length, 1)
  const failure = await stage(backup, 'mail')
  assert.equal(failure.attempts.length, 1)
  const retry = { org, id, job: failure.id, attempt: failure.attempts[0].id }
  await post('departure-retry', sam, retry, 403)
  await post('departure-retry', backup, { ...retry, org: 'south' }, 403)
  await post('departure-retry', backup, { ...retry, attempt: randomUUID() }, 409)
  const page = await managerPage()
  await openTenantPage(page,'admin-log')
  await page.getByRole('heading', { name: '离职与资源交接' }).waitFor()
  const retryForm = page
    .locator('form[action="/departure-retry"]')
    .filter({ has: page.locator('input[value="' + failure.id + '"]') })
  await retryForm.getByRole('button').click()
  await check(
    async () => (await stage(backup, 'mail')).cleanup === 'removed',
    'provider confirmation and conditional cleanup',
  )
  await post('departure-retry', backup, retry, 409)
  const done = await stage(backup, 'mail')
  assert.deepEqual(
    done.attempts.map((a) => a.status),
    ['failed', 'confirmed'],
  )
  assert.equal(done.attempts[1].references.length, 2)
  for (const ref of done.attempts[1].references) assert.ok(hits.some((h) => h.id === 'mail' && h.reference === ref))
  assert.equal(hits.filter((h) => h.id === 'mail').length, 3)
  const audit = await post('audit-download', backup, { org })
  assert.ok(audit.departures.some((d) => d.id === id && !Object.hasOwn(d, 'review')))
  for (const grant of grants.values())
    assert.ok(!JSON.stringify(audit).includes(grant.token) && !JSON.stringify(audit).includes(grant.refreshToken))
  await post('company-withdraw', sam, { org, id: assistant })
  assert.equal((await post('group-directory', backup, { org })).releases[0].status, 'withdrawn')
  await post('restore', backup, { org, target: 'ada' })
  ada = await login('ada')
  assert.ok(!(await library('index', ada)).items.some((d) => d.id === corp))
  assert.ok((await library('index', ada)).items.some((d) => d.id === privateId))
  assert.equal(
    (
      await fetch(app.origin + '/objects/' + corp + '/link', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + ada },
      })
    ).status,
    404,
  )
  assert.equal((await library('document', backup, { owner: 'ada', id: corp })).role, 'viewer')
  await openTenantPage(page,'admin-log')
  await page
    .locator('.withdrawal')
    .filter({ has: page.getByText('mail', { exact: true }) })
    .locator('summary')
    .click()
  await page.getByText(done.attempts[1].references[0], { exact: false }).first().waitFor()
  if (process.env.DSH_GROUP_CAPTURE)
    await page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: '离职与资源交接' }) })
      .last()
      .screenshot({ path: join(process.env.DSH_GROUP_CAPTURE, 'departure-receipts.png') })
  console.log(
    'PASS company document and assistant custody, original bytes and revisions, recipient management, private isolation, mandatory in-company recipient, rehired identity, idempotent commit',
  )
  console.log(
    'PASS local denial before remote reply, live OAuth adapter 429 and explicit retry, two provider references, shared accounts retained, rotated credential protected, concurrent retry deduplicated, unknown outcome, persisted history, scoped audit, Edge retry',
  )
} finally {
  mode = 'ok'
  release?.()
  await close()
  authority.closeAllConnections()
  await new Promise((r) => authority.close(r))
  await rm(root, { recursive: true, force: true })
}
