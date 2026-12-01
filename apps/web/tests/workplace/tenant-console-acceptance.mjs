/** Exercise tenant navigation, employee publishing, sharing and administrative isolation on the shipped profile. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { boot, keys, objectServer, prepare } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root = await mkdtemp(join(tmpdir(), 'tenant-console-test-'))
const org = 'north'
process.env.DSH_WORKPLACE_GOVERNANCE = '1'
process.env.DSH_TEST_COLLAB = '1'
process.env.DSH_WORKPLACE_GROUP_FILE = join(root, 'group.json')
let app, store, browser
async function post(path, token, fields = {}, status = 200) {
  const response = await fetch(app.identity + '/api/' + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: new URLSearchParams(fields),
  })
  assert.equal(response.status, status, path + ' ' + (fields.operation ?? ''))
  return response.json()
}
async function library(path, token, fields, status = 200) {
  const response = await fetch(app.origin + '/library/' + path, {
    method: fields ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    ...(fields ? { body: JSON.stringify(fields) } : {}),
  })
  assert.equal(response.status, status, path)
  return response.json()
}
const expected = [
  '组织概览',
  '企业智能体',
  'AI 资源管理',
  '可观测中心',
  '客户端配置',
  '安全中心',
  '订阅与用量',
  '数据统计',
  '开放与集成',
  '日志管理',
  '组织与成员',
  '角色管理',
  '席位管理',
  '企业设置',
]
try {
  await prepare(root)
  await writeFile(
    process.env.DSH_WORKPLACE_GROUP_FILE,
    JSON.stringify({
      name: '集团体验',
      headquarters: 'south',
      administrators: ['lee'],
      companies: [
        { org, name: '青岚公司' },
        { org: 'south', name: '集团总部' },
      ],
      partnerApplications: [
        {
          org,
          id: 'agenda',
          name: '会议助手',
          provider: '本地验收',
          url: 'https://apps.example.invalid/agenda',
          licensed: true,
          seats: [{ user: 'sam', generation: 0 }],
        },
      ],
    }),
  )
  store = await objectServer(root)
  app = await boot(root, store.endpoint)
  const login = async (user) => (await post('login', '', { user, key: keys[user] })).session
  const admin = await login('ada'),
    member = await login('sam'),
    head = await login('lee')
  const tenant = (token, version, operation, fields = {}, status = 200) =>
    post('tenant-change', token, { org, version, operation, ...fields }, status)
  const resources = async (token) => (await post('tenant-resources', token)).resources
  await tenant(member, 0, 'profile', { name: 'denied' }, 403)
  await tenant(admin, 0, 'profile', { org: 'south', name: 'denied' }, 403)
  await tenant(admin, 0, 'profile', { name: '青岚研发', industry: '制造', contact: '总经办' })
  await tenant(admin, 0, 'welcome', { welcome: 'stale' }, 409)
  await tenant(admin, 1, 'billing', { billingDay: '29' }, 400)
  await post('group-change', admin, { org, revision: 0, action: 'department', name: '研发部' })
  const dept = (await post('group-directory', admin, { org })).departments[0].id
  const draft = { kind: 'instructions', name: '会议纪要', body: '输出议题和负责人', department: dept }
  await tenant(admin, 1, 'save', { ...draft, link: 'javascript:alert(1)' }, 400)
  await tenant(admin, 1, 'save', draft)
  assert.equal((await resources(member)).length, 0)
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const page = await browser.newPage({ viewport: { width: 1400, height: 960 }, locale: 'zh-CN' })
  page.setDefaultTimeout(6500)
  await page.goto(app.identity + '/?lang=zh')
  await page.locator('form[action="/login"] input[name=user]').fill('ada')
  await page.locator('form[action="/login"] input[name=key]').fill(keys.ada)
  await page.locator('form[action="/login"] button').click()
  const rail = () => page.locator('aside > nav')
  const geometry = () => page.evaluate(() => {
    const header = document.querySelector('.top').getBoundingClientRect()
    const sidebar = document.querySelector('aside').getBoundingClientRect()
    const main = document.querySelector('main').getBoundingClientRect()
    return { headerX: header.x, headerWidth: header.width, sidebarWidth: sidebar.width,
      aligned: Math.abs(header.bottom - sidebar.top) < 1 && Math.abs(main.top - sidebar.top) < 1,
      overflow: document.documentElement.scrollWidth > innerWidth }
  })
  const shell = await geometry()
  assert.equal(shell.headerX, 0)
  assert.equal(shell.headerWidth, 1400)
  assert.equal(shell.sidebarWidth, 232)
  assert.equal(shell.aligned, true)
  assert.equal(shell.overflow, false)
  assert.deepEqual(
    await rail().locator(':scope > form > button span,:scope > details > summary > span').allTextContents(),
    expected,
  )
  const leaves = await rail()
    .locator('form:has(input[name=screen])')
    .evaluateAll((forms) =>
      forms.map((f) => ({ id: f.elements.screen.value, title: f.querySelector('button').textContent.trim() })),
    )
  assert.equal(new Set(leaves.map((p) => p.id)).size, 45)
  assert.equal(leaves.some(p => p.id === 'provision'), false)
  for (const summary of await rail().locator(':scope>details>summary').all()) {
    if (!(await summary.evaluate(el => el.parentElement.open))) await summary.click()
  }
  const expectedMenu = new URL('./expected/tenant-menu.txt', import.meta.url)
  const menuSnapshot = (await rail().ariaSnapshot()) + '\n'
  if (process.env.DSH_UPDATE_TENANT_EXPECTED === '1') await writeFile(expectedMenu, menuSnapshot)
  assert.equal(menuSnapshot, await readFile(expectedMenu, 'utf8'))
  async function open(id, mobile = false) {
    const nav = mobile ? page.locator('.mobile-nav nav') : rail()
    const button = nav
      .locator('form')
      .filter({ has: page.locator('input[name=screen][value="' + id + '"]') })
      .getByRole('button', { includeHidden: true })
    if (!(await button.isVisible())) await button.locator('xpath=ancestor::details[1]/summary').click()
    const [response] = await Promise.all([page.waitForNavigation(), button.click()])
    assert.equal(response.status(), 200, id)
    assert.equal(await page.locator('main h1').innerText(), leaves.find((p) => p.id === id).title)
    if (id === 'knowledge' || id === 'operations')
      assert.equal(await page.locator('main .tenant-extension').innerText(), '私有部署扩展')
    else assert.match(
      await page.locator('main .tenant-help').getAttribute('href'),
      /^https:\/\/cloud\.tencent\.com\/document\/product\/1831\/\d+$/u,
    )
    if (!mobile) assert.deepEqual(await geometry(), shell, id + ' shares the same console navigation')
    assert.equal(await nav.locator('[aria-current=page]').count(), 1)
    assert.equal(await button.getAttribute('aria-current'), 'page')
    if (mobile) assert.equal(await page.locator('aside>.mobile-nav').evaluate(el => el.open), false)
    else assert.equal(await button.isVisible(), true)
  }
  const capture = async (name) => {
    if (process.env.DSH_GROUP_CAPTURE)
      await page.screenshot({ path: join(process.env.DSH_GROUP_CAPTURE, 'tenant-' + name + '.png') })
  }
  await capture('overview')
  for (const leaf of leaves) await open(leaf.id)
  console.log('Browser opened ' + leaves.length + ' company screens under all 14 primary menu items')
  await open('visibility')
  assert.equal(await page.getByText('尚未开放', { exact: true }).count(), 3)
  assert.equal(await page.locator('main form:not([action="/console"])').count(), 0)
  for (const [token, scope] of [[member, org], [admin, 'south']]) {
    const denied = await fetch(app.identity + '/console', { method: 'POST',
      body: new URLSearchParams({ session: token, org: scope, view: 'access', screen: 'visibility', lang: 'zh' }) })
    assert.equal(denied.status, 403)
  }
  await open('directory')
  await page.getByRole('button', { name: '批量操作', exact: true }).click()
  await page.getByRole('button', { name: '批量导入与更新', exact: true }).click()
  assert.equal(await rail().locator('[aria-current=page]').innerText(), '组织架构')
  await open('overview')
  await rail().getByRole('button', { name: '组织概览', exact: true }).focus()
  await page.setViewportSize({ width: 650, height: 900 })
  await page.waitForFunction(() => document.activeElement === document.querySelector('.mobile-nav>summary'))
  await page.setViewportSize({ width: 651, height: 900 })
  await page.waitForFunction(() => document.activeElement === document.querySelector('aside>nav [aria-current=page]'))
  for (const width of [780, 781]) {
    await page.setViewportSize({ width, height: 900 })
    const current = await geometry()
    assert.equal(current.aligned, true)
    assert.equal(current.overflow, false)
    assert.ok((await rail().locator('.beta').boundingBox()).height <= 20)
  }
  await page.setViewportSize({ width: 1400, height: 960 })
  await open('directory')
  await capture('navigation-directory')
  await open('instructions')
  const publish = page
    .locator('main form[action="/tenant-change"]')
    .filter({ has: page.locator('input[value="publish"]') })
  const id = await publish.locator('input[name=id]').inputValue()
  await publish.getByRole('button').click()
  assert.equal((await resources(member)).length, 0)
  await post('group-change', admin, { org, revision: 1, action: 'assign', user: 'sam', department: dept })
  assert.equal((await resources(member))[0].id, id)
  assert.equal((await resources(head)).length, 0)
  await tenant(admin, 3, 'withdraw', { id, kind: 'instructions' })
  assert.equal((await resources(member)).length, 0)
  await tenant(admin, 4, 'landing', { landing: 'account' })
  await tenant(admin, 5, 'welcome', { welcome: '欢迎来到青岚研发' })
  const employee = await browser.newPage()
  await employee.goto(app.identity + '/?lang=zh')
  await employee.locator('input[name=user]').fill('sam')
  await employee.locator('input[name=key]').fill(keys.sam)
  await employee.locator('form[action="/login"] button').click()
  await employee.getByText('欢迎来到青岚研发', { exact: true }).waitFor()
  assert.equal(await employee.locator('aside > nav input[name=screen][value=roles]').count(), 0)
  assert.equal(await employee.locator('main h1').innerText(), '个人账号')
  const doc = randomUUID(),
    uploaded = await fetch(app.origin + '/objects/' + doc, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + admin, 'content-type': 'application/octet-stream' },
      body: 'meeting notes',
    })
  assert.ok(uploaded.ok, 'document upload ' + uploaded.status)
  await library('share', admin, { id: doc, name: '会议记录.md' })
  const invite = { scope: doc, owner: 'ada', user: 'sam', role: 'viewer' }
  await library('permission', admin, invite)
  const invitation = (await library('index', member)).invites[0].invite
  await tenant(admin, 6, 'sharing', { enabled: 'off' })
  await library('permission', admin, invite, 403)
  await library('accept', member, { invite: invitation }, 403)
  await tenant(admin, 7, 'sharing', { enabled: 'on' })
  await library('accept', member, { invite: invitation })
  await tenant(admin, 8, 'sharing', { enabled: 'off' })
  await library('permission', admin, { ...invite, role: null })
  const audit = await post('audit-download', admin, { org })
  assert.equal(audit.tenant.filter((r) => r.action === 'sharing').length, 3)
  assert.ok(!JSON.stringify(audit.tenant).includes(draft.body))
  await open('roles')
  await capture('roles')
  await open('seats')
  await page
    .locator('main form[action="/enterprise-preview"]')
    .filter({ has: page.locator('input[value=limit]') })
    .locator('input[name=seats]')
    .fill('8')
  await page.getByRole('button', { name: '调整上限', exact: true }).click()
  const apply = page.locator('main form[action="/enterprise-apply"]')
  await apply.locator('[name=reason]').fill('本机验收')
  await apply.getByRole('button').click()
  assert.equal(await page.locator('main h1').innerText(), '席位管理')
  assert.equal(await page.locator('main input[name=seats]').inputValue(), '8')
  await capture('seats')
  await page.emulateMedia({ colorScheme: 'dark' })
  await open('models')
  await capture('dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('aside > .mobile-nav > summary').click()
  await open('directory', true)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('aside > .mobile-nav > summary').click()
  await capture('mobile')
  await tenant(admin, 9, 'partner-distribution', { id: 'agenda', enabled: 'on', department: dept })
  assert.deepEqual(
    (await post('tenant-resources', member)).apps.map((a) => a.id),
    ['agenda'],
  )
  assert.deepEqual((await post('tenant-resources', admin)).apps, [])
  await tenant(admin, 10, 'partner-distribution', { id: 'agenda', enabled: 'off' })
  assert.deepEqual((await post('tenant-resources', member)).apps, [])
  await tenant(admin, 11, 'add-landing-rule', { scope: 'department', target: dept, priority: 8, landing: 'knowledge' })
  await tenant(admin, 12, 'add-landing-rule', { scope: 'member', target: 'sam', priority: 2, landing: 'assistants' })
  await tenant(admin, 13, 'add-landing-rule', { scope: 'member', target: 'sam', priority: 2, landing: 'account' }, 409)
  assert.equal((await post('tenant-resources', member)).landing, 'assistants')
  assert.equal((await post('tenant-resources', admin)).landing, 'account')
  await open('landing', true)
  const remove = page.locator('main tr').filter({ hasText: 'sam' }).getByRole('button', { name: '移除' })
  await remove.click()
  assert.equal((await post('tenant-resources', member)).landing, 'knowledge')
  await tenant(admin, 14, 'sharing', { enabled: 'on' })
  await library('permission', admin, invite)
  await library('accept', member, { invite: (await library('index', member)).invites[0].invite })
  await post('group-change', admin, {
    org,
    revision: 2,
    action: 'submit',
    department: dept,
    title: '部门助手',
    version: '1',
    owner: 'ada',
    document: doc,
  })
  const release = (await post('group-directory', admin, { org })).releases[0].id
  await post('group-change', head, { org, revision: 3, action: 'approve', id: release })
  await post('assistant-source', member, { id: release })
  await tenant(admin, 15, 'assistants', { enabled: 'off' })
  await post('assistant-source', member, { id: release }, 403)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1400, height: 960 })
  await open('directory')
  await capture('navigation-dark')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('aside>.mobile-nav>summary').click()
  await page.locator('.mobile-nav [aria-current=page]').scrollIntoViewIfNeeded()
  await capture('navigation-mobile-dark')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await browser.close()
  browser = undefined
  await app.close()
  app = undefined
  app = await boot(root, store.endpoint)
  const restored = await login('ada')
  assert.equal((await post('tenant-resources', restored)).name, '青岚研发')
  assert.equal((await post('audit-download', restored, { org })).tenant.length, 16)
  console.log(
    'Passed publication visibility, role and company scope, document invitation policy, seat review, employee landing, audit, mobile navigation and restart persistence.',
  )
} finally {
  await browser?.close()
  await app?.close()
  await store?.close()
  await rm(root, { recursive: true, force: true })
}
