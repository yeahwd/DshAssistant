/** Local multi-account acceptance through the public profile, dedicated API and Chromium UI. */
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, writeFile, cp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { launchProfile } from './profile.mjs'

const root = await mkdtemp(join(tmpdir(), 'workplace-accept-')),
  backup = await mkdtemp(join(tmpdir(), 'workplace-restore-'))
const southernAdmin = 'lee.' + 'a'.repeat(60)
const key = Object.fromEntries(['rita', 'sam', southernAdmin].map((user) => [user, randomBytes(32).toString('hex')]))
const accounts = Object.entries(key).map(([user, value]) => ({
  user,
  org: user === southernAdmin ? 'south' : 'north',
  role: user === 'sam' ? 'member' : 'admin',
  keyDigest: createHash('sha256').update(value).digest('hex'),
}))
const evidence = process.env.DSH_WORKPLACE_CAPTURE
let app, browser, oldToken
async function request(action, token, data = {}) {
  return fetch(app.origin + '/api/' + action, {
    method: 'POST',
    headers: token ? { authorization: 'Bearer ' + token } : {},
    body: new URLSearchParams(data),
    signal: AbortSignal.timeout(20000),
  })
}
async function login(user) {
  const res = await request('login', '', { user, key: key[user] })
  assert.equal(res.status, 200)
  return (await res.json()).session
}
async function checkPage(view, name) {
  const directory = new URL('../expected/workplace-identity/', import.meta.url)
  const file = new URL(name + '.expected.md', directory)
  const snapshot = (await view.locator('main').ariaSnapshot()).replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/gu, '{{time}}') + '\n'
  if (process.env.DSH_SNAPSHOT === 'refresh') {
    await mkdir(directory, { recursive: true })
    await writeFile(file, snapshot)
  } else {
    assert.equal(snapshot, await readFile(file, 'utf8'))
  }
}
try {
  await writeFile(join(root, 'accounts.json'), JSON.stringify(accounts), { mode: 0o600 })
  app = await launchProfile(root, { source: process.env.DSH_EXAMPLE_MODE === 'src' })
  const admin = await login('rita'),
    member = await login('sam'),
    foreign = await login(southernAdmin)
  oldToken = admin
  for (const [token, org, target] of [
    [foreign, 'north', 'sam'],
    [admin, 'south', southernAdmin],
  ]) {
    for (const action of [
      'roster',
      'download',
      'audit',
      'watch',
      'export',
      'export-result',
      'restore',
      'revoke',
      'close',
    ]) {
      const res = await request(action, token, { org, target, confirm: target })
      assert.equal(res.status, 403, action)
      assert.doesNotMatch(await res.text(), /rita|sam|lee/u)
    }
  }
  for (const [token, org, target] of [[admin, 'north', southernAdmin], [foreign, 'south', 'sam']]) {
    for (const action of ['revoke', 'restore', 'close']) {
      assert.equal((await request(action, token, { org, target, confirm: target })).status, 403)
    }
  }
  assert.equal((await request('audit', member, { org: 'north' })).status, 403)
  assert.equal((await request('revoke', member, { org: 'north', target: 'rita' })).status, 403)
  assert.equal((await request('roster', '', { org: 'north' })).status, 401)
  assert.equal((await request('session/prompt', admin)).status, 404)
  const roster = await (await request('download', member, { org: 'north' })).json()
  assert.deepEqual(
    roster.map((x) => x.user),
    ['rita', 'sam'],
  )
  const watch = (await request('watch', member, { org: 'north' })).body.getReader()
  assert.match(new TextDecoder().decode((await watch.read()).value), /sam/u)
  assert.equal((await request('export', member, { org: 'north' })).status, 202)
  assert.deepEqual(await (await request('export-result', member, { org: 'north' })).json(), roster)
  const { log } = await app.call('bind', { token: member })
  assert.ok(!log.includes(member))
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const view = await browser.newPage({ locale: 'en-US', viewport: { width: 390, height: 844 } })
  await view.goto(app.origin + '/?lang=zh')
  await view.getByLabel('账号', { exact: true }).fill('rita')
  await view.getByLabel('访问密钥').fill(key.rita)
  const [signIn] = await Promise.all([
    view.waitForResponse((r) => r.url() === app.origin + '/login'),
    view.getByRole('button', { name: '登录', exact: true }).click(),
  ])
  assert.equal(signIn.status(), 200, 'same-origin browser sign-in')
  await view.getByRole('heading', { name: '成员', exact: true }).waitFor()
  assert.equal(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await view.getByRole('button', { name: '撤销访问' }).click()
  await view.getByRole('button', { name: '恢复访问' }).waitFor()
  await checkPage(view, 'zh-admin')
  if (evidence) await view.screenshot({ path: join(evidence, 'organization-zh.png'), fullPage: true })
  assert.equal((await watch.read()).done, true)
  for (const action of ['self', 'download', 'watch', 'export-result'])
    assert.equal((await request(action, member, { org: 'north' })).status, 401)
  assert.equal((await app.call('saved-tool')).denied, true)
  assert.equal((await request('login', '', { user: 'sam', key: key.sam })).status, 401)
  assert.deepEqual(
    (await (await request('audit', admin, { org: 'north' })).json()).map((x) => [x.actor, x.org, x.action, x.subject]),
    [['rita', 'north', 'revoke', 'sam']],
  )
  await view.getByRole('button', { name: '恢复访问' }).click()
  await view.getByRole('button', { name: '撤销访问' }).waitFor()
  assert.equal((await request('self', member)).status, 401)
  await view.getByRole('button', { name: '退出登录' }).click()
  await view.getByRole('button', { name: '登录', exact: true }).waitFor()
  await view.goto(app.origin + '/?lang=en')
  await view.getByLabel('Account', { exact: true }).fill('sam')
  await view.getByLabel('Access key').fill(key.sam)
  await view.getByRole('button', { name: 'Sign in' }).click()
  await view.getByRole('heading', { name: 'Members', exact: true }).waitFor()
  await checkPage(view, 'en-member')
  if (evidence) await view.screenshot({ path: join(evidence, 'organization-en.png'), fullPage: true })
  const restored = await login('sam')
  assert.equal((await request('close', restored, { org: 'north', target: 'sam', confirm: '' })).status, 400)
  await view.getByLabel('Type your account name').fill('sam')
  await view.getByRole('button', { name: 'Close account' }).click()
  await view.getByText('Account closed', { exact: true }).waitFor()
  assert.equal((await request('self', restored)).status, 401)
  await view.emulateMedia({ colorScheme: 'dark' })
  await view.setViewportSize({ width: 320, height: 780 })
  await view.goto(app.origin + '/?lang=en')
  await view.getByLabel('Account', { exact: true }).fill(southernAdmin)
  await view.getByLabel('Access key').fill(key[southernAdmin])
  await view.getByRole('button', { name: 'Sign in' }).click()
  await view.getByRole('heading', { name: 'Members' }).waitFor()
  assert.equal(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await view.getByLabel('Type your account name').focus()
  if (evidence) await view.screenshot({ path: join(evidence, 'organization-dark-narrow.png'), fullPage: true })
  await view.getByLabel('Type your account name').fill('wrong')
  await view.getByRole('button', { name: 'Close account' }).click()
  await view.getByText('Check the confirmation and try again.').waitFor()
  await view.setViewportSize({ width: 1024, height: 768 })
  if (evidence) await view.screenshot({ path: join(evidence, 'organization-dark-confirmation.png') })
  const redundant = await login('rita')
  assert.equal((await request('logout', redundant)).status, 200)
  assert.equal((await request('self', redundant)).status, 401)
  const liveResponse = await request('watch', admin, { org: 'north' })
  const beforeUnload = liveResponse.body.getReader()
  await beforeUnload.read()
  assert.equal((await app.call('unload')).removed, true)
  assert.equal((await beforeUnload.read()).done, true)
  await assert.rejects(request('self', admin))
  await browser.close()
  browser = undefined
  await app.close()
  app = undefined
  await cp(join(root, 'home'), join(backup, 'home'), { recursive: true, verbatimSymlinks: true })
  await cp(join(root, 'accounts.json'), join(backup, 'accounts.json'))
  app = await launchProfile(backup, { sessionTtlMs: 3000 })
  assert.equal((await request('self', oldToken)).status, 401)
  assert.equal((await request('login', '', { user: 'sam', key: key.sam })).status, 401)
  const audit = await (await request('audit', await login('rita'), { org: 'north' })).json()
  assert.deepEqual(
    audit.map((x) => x.action),
    ['revoke', 'restore', 'close'],
  )
  assert.deepEqual(await (await request('audit', await login(southernAdmin), { org: 'south' })).json(), [])
  const expiring = await login('rita')
  const expiringStream = (await request('watch', expiring, { org: 'north' })).body.getReader()
  assert.equal((await expiringStream.read()).done, false)
  assert.equal((await expiringStream.read()).done, true)
  assert.equal((await request('self', expiring)).status, 401)
  console.log(
    'PASS public profile, two organizations, three accounts, scoped tools/API/download/stream/export, zh/en UI, live revocation, account closure, plugin unload and local backup restoration',
  )
} catch (error) {
  console.error(error)
  throw error
} finally {
  try {
    await browser?.close()
    await app?.close()
  } finally {
    await Promise.all([root, backup].map((path) => rm(path, { recursive: true, force: true })))
  }
}
