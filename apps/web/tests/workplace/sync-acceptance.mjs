/** Two isolated browser replicas and a real document worker on the public workplace profile. */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import {
  boot,
  digest,
  keys,
  objectServer,
  prepare,
  query,
} from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root = await mkdtemp(join(tmpdir(), 'workplace-sync-'))
const capture = process.env.DSH_TEST_SYNC_EVIDENCE
const localStore = 'workplace.sync.v1'
const input = 'Offline document task\n'
let app, server
const clients = new Set()
async function closeDevices() {
  await Promise.all([...clients].map(context=>context.close()))
  clients.clear()
}
const start = () => boot(root, server.endpoint, undefined, 'workplace-worker')
const replica = (p) => p.evaluate((key) => JSON.parse(localStorage.getItem(key)), localStore)
async function device(name, lang, dark, width, offline = false) {
  const context = await chromium.launchPersistentContext(join(root, 'device-' + name), {
    offline,
    locale: lang,
    colorScheme: dark ? 'dark' : 'light',
    timezoneId: 'UTC',
    viewport: { width, height: 880 },
  })
  clients.add(context)
  context.on('close',()=>clients.delete(context))
  const page = context.pages()[0] ?? await context.newPage()
  page.setDefaultTimeout(9000)
  await page.goto(app.sync + '/?lang=' + lang)
  if (offline) return {context,page}
  await page.locator('[name=user]').fill('sam')
  await page.locator('[name=key]').fill(keys.sam)
  await page.locator('[name=name]').fill(name)
  await page.locator('#login button').click()
  await page.locator('#home').waitFor({ state: 'visible' })
  return { context, page }
}
async function save(page, kind, title, content, at) {
  await page.locator('#new').click()
  await page.locator('[name=kind]').selectOption(kind)
  await page.locator('[name=title]').fill(title)
  await page.locator('[name=content]').fill(content)
  if (at) await page.locator('[name=at]').fill(at)
  await page.locator('#editor button').first().click()
}
async function snap(page, name) {
  if (capture) {
    await mkdir(capture, { recursive: true })
    await page.screenshot({ path: join(capture, name + '.png'), fullPage: true })
  }
}
async function waitFor(test, message) {
  const limit = Date.now() + 22000
  while (Date.now() < limit) {
    if (await test()) return
    await delay(100)
  }
  throw new Error(message)
}
const request = (origin, token, path, method = 'GET', body) =>
  fetch(origin + path, {
    method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  })
try {
  assert.ok(process.env.DSH_TEST_WORKER_SOCKET && process.env.DSH_TEST_WORKER_IMAGE && process.env.DSH_TEST_RCLONE)
  process.env.DSH_WORKPLACE_SYNC_PORT = '0'
  await prepare(root, process.env.DSH_TEST_WORKER_BUNDLE ?? fileURLToPath(new URL('../../../../packages/bundle/workplace-worker', import.meta.url)))
  await writeFile(
    join(root, 'worker.json'),
    JSON.stringify({
      provider: 'docker',
      socketPath: process.env.DSH_TEST_WORKER_SOCKET,
      image: process.env.DSH_TEST_WORKER_IMAGE,
      port: 0,
      pollMs: 220,
      leaseMs: 30000,
      timeoutMs: 8000,
      maxPending: 12,
      maxBodyBytes: 65536,
      maxDelaySeconds: 60,
      memoryBytes: 33554432,
      nanoCpus: 250000000,
      pidsLimit: 24,
      workspaceBytes: 1048576,
    }),
    { mode: 0o600 },
  )
  server = await objectServer(root)
  app = await start()
  if (process.env.DSH_TEST_WORKER_ENTRY) {
    await app.checkWorkerEntry()
    console.log('PASS Loader executed the specified worker entry')
  }
  assert.ok(app.sync, 'sync service must be exposed by the public profile')
  const local = await app.localPlan()
  assert.deepEqual(local.titles, ['Private reminder'])
  let a = await device('Office', 'zh', false, 890)
  const b = await device('Travel', 'en', true, 390)
  await b.page.getByText('No items yet').waitFor()
  await b.page.getByText('Up to date', { exact: true }).waitFor()
  const empty = (await b.page.locator('main').ariaSnapshot()) + '\n'
  const expected = new URL('../expected/workplace-sync-empty.expected.md', import.meta.url)
  if (process.env.DSH_SNAPSHOT === 'refresh') await writeFile(expected, empty)
  else assert.equal(empty, await readFile(expected, 'utf8'))
  await snap(b.page, 'empty')
  await a.page.locator('#new').click()
  await a.page
    .locator('[name=file]')
    .setInputFiles(fileURLToPath(new URL('../../../../snapshots/web/office-experts/session.v4.jsonl', import.meta.url)))
  await a.page.getByText('保存到账号前，请核对下方文字。').waitFor()
  await a.page.locator('[name=title]').fill('Conversation')
  await a.page.locator('#editor button').first().click()
  await b.page.getByRole('button', { name: 'Conversation', exact: true }).click()
  assert.match(await b.page.locator('#transcript').innerText(), /EXPERT-TASK-OK/u)
  const messages = Object.values((await replica(b.page)).entries)[0].value.messages
  assert.deepEqual(
    messages.map((m) => m.role),
    ['user', 'assistant'],
  )
  await b.page.locator('#new').click()
  await b.page.locator('[name=kind]').selectOption('expert')
  const expert = {
    deleted: false,
    enabled: true,
    revision: 1,
    versions: [
      {
        version: 1,
        name: 'Editor',
        instructions: 'Original instructions',
        files: true,
        shell: true,
        skills: ['private-skill'],
        connectors: ['private-connector'],
      },
    ],
  }
  await b.page
    .locator('[name=file]')
    .setInputFiles({ name: 'expert.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(expert)) })
  await b.page.getByText('Review the text before saving it to your account.').waitFor()
  await b.page.locator('#editor button').first().click()
  const edit = async (p, text) => {
    await p.getByRole('button', { name: 'Editor', exact: true }).click()
    await p.locator('[name=content]').fill(text)
    await p.locator('#editor button').first().click()
  }
  await a.page.getByRole('button', { name: 'Editor', exact: true }).waitFor()
  await a.page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const cached = await a.page.evaluate(async () => (await (await caches.open('workplace-sync-shell-v1')).keys()).map(r=>new URL(r.url).pathname+new URL(r.url).search).sort())
  assert.deepEqual(cached,['/?lang=en','/?lang=zh','/client.mjs'])
  await a.context.setOffline(true)
  await a.page.reload({ waitUntil: 'domcontentloaded' })
  await a.page.getByText('离线，修改保存在本设备').waitFor()
  await edit(a.page, 'Offline draft')
  await waitFor(
    async () => Object.values((await replica(a.page)).outbox).some((e) => e.value.instructions === 'Offline draft'),
    'offline edit was not queued',
  )
  await a.context.close()
  a = await device('Office', 'zh', false, 890, true)
  assert.ok(Object.values((await replica(a.page)).outbox).some(e=>e.value.instructions==='Offline draft'))
  let deliveryAttempts = 0
  await b.page.route('**/edits', async (route) => {
    if (++deliveryAttempts === 1) {
      const reply = await route.fetch()
      assert.equal(reply.status(), 200)
      await route.abort('failed')
    } else await route.continue()
  })
  await edit(b.page, 'Server edit')
  await waitFor(
    async () => Object.values((await replica(b.page)).entries).some((e) => e.value.instructions === 'Server edit'),
    'remote edit not acknowledged',
  )
  assert.ok(deliveryAttempts >= 2)
  await b.page.unroute('**/edits')
  await a.context.setOffline(false)
  await a.page
    .getByRole('button', { name: '采用我的修改' })
    .waitFor()
    .catch(async (error) => {
      console.error(await a.page.locator('main').ariaSnapshot())
      throw error
    })
  assert.match(await a.page.locator('#conflicts').innerText(), /Server edit/u)
  assert.match(await a.page.locator('#conflicts').innerText(), /Offline draft/u)
  await snap(a.page, 'conflict')
  await a.page.getByRole('button', { name: '采用我的修改' }).click()
  await waitFor(
    async () => Object.values((await replica(b.page)).entries).some((e) => e.value.instructions === 'Offline draft'),
    'resolution did not converge',
  )
  console.log('PASS independent persistent Chromium processes, offline restart with queued edit, cached public shell only, committed edit retried after a dropped response')
  console.log('PASS isolated device enrollment, session transcript, offline expert conflict and explicit convergence')
  const at = new Date(Date.now() + 6800).toISOString().slice(0, 19)
  await save(a.page, 'plan', 'Document count', input, at)
  await b.page.getByRole('button', { name: 'Document count' }).waitFor()
  await a.context.setOffline(true)
  await b.context.setOffline(true)
  assert.ok(Date.now() < Date.parse(at + 'Z'))
  await waitFor(
    () => query(root, 'SELECT value FROM u_workplace_jobs_jobs').some((r) => JSON.parse(r.value).state === 'succeeded'),
    'real offline server job did not complete',
  )
  const rows = query(root, 'SELECT value FROM u_workplace_sync_accounts')
  const runs = JSON.parse(rows[0].value).runs
  assert.equal(runs.length, 1)
  console.log('PASS both clients disconnected before due time; a real Docker document worker completed on the server')
  await a.context.setOffline(false)
  await b.context.setOffline(false)
  for (const client of [a, b]) {
    await client.page.locator('#runs a').click()
    await waitFor(
      async () => (await client.page.locator('#output').innerText()).trim() === '22 1 3 ' + digest(input),
      'worker digest and report do not match',
    )
    for (let n = 0; n < 3; n++) await client.page.locator('#retry').click()
    assert.equal(await client.page.locator('#runs li').count(), 1)
    assert.ok(await client.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await snap(a.page, 'result')
  await snap(b.page, 'result-narrow-dark')
  const authorized = await replica(a.page),
    revoked = await replica(b.page)
  assert.equal(authorized.cursor, revoked.cursor)
  assert.equal(Object.values(authorized.entries).length, 3)
  assert.ok(!JSON.stringify(authorized.entries).includes('Private reminder'))
  assert.deepEqual((await app.localPlan(local.id)).titles, ['Private reminder'])
  console.log('PASS local Schedule reminder remains private, and cloud plan is absent from local Schedule catalog')
  assert.equal(JSON.stringify(authorized).includes(keys.sam), false)
  const content = JSON.stringify(authorized.entries)
  for (const local of ['private-skill', 'private-connector', 'danger-full-access', 'runtime-context', '{{cwd}}'])
    assert.ok(!content.includes(local))
  const button = a.page.locator('#devices li').filter({ hasText: 'Travel' }).getByRole('button')
  await button.click()
  await b.page.locator('#login').waitFor({ state: 'visible' })
  for (const [path, method, body] of [
    ['/changes', 'GET'],
    ['/results/' + runs[0].id, 'GET'],
    ['/edits', 'POST', { id: runs[0].plan, op: crypto.randomUUID(), base: 0, value: { kind: 'deleted' } }],
  ]) {
    assert.equal((await request(app.sync, revoked.token, path, method, body)).status, 401)
  }
  assert.equal(await replica(b.page), null)
  console.log(
    'PASS same verified report on both devices; repeated notification reads, revoked read/write/result denied',
  )
  await closeDevices()
  await app.close()
  app = undefined
  app = await start()
  const delta = await (await request(app.sync, authorized.token, '/changes?after=' + authorized.cursor)).json()
  assert.deepEqual(delta.runs, [])
  assert.deepEqual(delta.entries, [])
  assert.equal(delta.cursor, authorized.cursor)
  assert.equal((await request(app.sync, revoked.token, '/changes')).status, 401)
  assert.equal(query(root, 'SELECT key FROM u_workplace_jobs_jobs').length, 1)
  console.log('PASS same database after full profile restart, same cursor, one job, revocation retained')
  const recovered = await device('Recovered', 'en', false, 740)
  await save(recovered.page, 'plan', 'Visible run', input, new Date(Date.now() + 4200).toISOString().slice(0, 19))
  await recovered.page.locator('#runs li').filter({ hasText: 'Visible run' }).filter({ hasText: 'Running' }).waitFor()
  await snap(recovered.page, 'running')
  await recovered.page.locator('#runs li').filter({ hasText: 'Visible run' }).getByRole('link').waitFor()
  const due = Date.now() + 5400
  await save(recovered.page, 'plan', 'Revoked membership', input, new Date(due).toISOString().slice(0, 19))
  await waitFor(
    async () =>
      Object.values((await replica(recovered.page)).entries).some((e) => e.value.title === 'Revoked membership'),
    'revocation test plan missing',
  )
  const identity = (action, fields, token) =>
    fetch(app.identity + '/api/' + action, {
      method: 'POST',
      headers: token ? { authorization: 'Bearer ' + token } : {},
      body: new URLSearchParams(fields),
    })
  const admin = await (await identity('login', { user: 'ada', key: keys.ada })).json()
  assert.equal((await identity('revoke', { org: 'north', target: 'sam' }, admin.session)).status, 200)
  await waitFor(
    () =>
      JSON.parse(query(root, 'SELECT value FROM u_workplace_sync_accounts')[0].value).runs.some(
        (r) => r.title === 'Revoked membership' && r.state === 'denied',
      ),
    'due plan was not denied',
  )
  assert.equal((await identity('restore', { org: 'north', target: 'sam' }, admin.session)).status, 200)
  const active = await device('Reenrolled', 'en', false, 740)
  const denied = active.page.locator('#runs li').filter({ hasText: 'Revoked membership' })
  await denied.filter({ hasText: 'Access denied' }).waitFor()
  assert.equal(await denied.getByRole('link').count(), 0)
  await snap(active.page, 'denied')
  assert.equal((await request(app.sync, authorized.token, '/changes')).status, 403)
  assert.equal(query(root, 'SELECT key FROM u_workplace_jobs_jobs').length, 2)
  console.log(
    'PASS visible running notification; membership revoked before due time, terminal denial observed after reenrollment, no worker for denied plan',
  )
  await app.unload('workplace-jobs')
  await assert.rejects(fetch(app.sync + '/changes', {signal:AbortSignal.timeout(3000)}))
  console.log('PASS plugin unload closed the sync listener and stopped accepting device requests')
} finally {
  try {
    await closeDevices()
  } finally {
    try {
      await app?.close()
    } finally {
      try {
        await server?.close()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  }
}
