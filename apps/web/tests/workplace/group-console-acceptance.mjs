/** Exercise the signed-in group console, its resource providers and existing employee sessions. */
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { cp, mkdtemp, writeFile, rm, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { catalogFiles, catalogSettings, verifyPhase } from './phase-two-acceptance.mjs'
import { verifyEnterprise } from './enterprise-access-acceptance.mjs'
import { openTenantPage } from './tenant-navigation.mjs'
import { chromium } from 'playwright'
import {
  boot,
  keys,
  objectServer,
  prepare,
  addGovernanceConnector,
} from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root = await mkdtemp(join(tmpdir(), 'group-console-accept-')),
  restoreRoot = await mkdtemp(join(tmpdir(), 'group-console-restore-')),
  org = 'north'
const mapping = {
  name: '青岚集团',
  headquarters: 'south',
  administrators: ['lee'],
  auditors: ['auditor'],
  operators: ['operator'],
  delegations: [{ user: 'ada', org: 'south', expires: '2020-01-01T00:00:00Z' }],
  companies: [
    { org: 'south', name: '集团总部' },
    { org, name: '华东公司' },
  ],
  connectorBindings: [{ org: 'south', user: 'lin', generation: 0, connector: 'mail', action: 'read', account: 'test' }],
  baseline: { models: ['library-test text'], connectors: ['mail'], maxActiveJobs: 3, retentionDays: null },
}
process.env.DSH_TEST_COLLAB = '1'
process.env.DSH_WORKPLACE_GOVERNANCE = '1'
process.env.DSH_WORKPLACE_GROUP_FILE = join(root, 'group.json')
const captures = process.env.DSH_GROUP_CAPTURE
const hdr = (token) => ({ authorization: 'Bearer ' + token })
let browser, app, store
async function post(path, token, data = {}, expected = 200) {
  const response = await fetch(app.identity + '/api/' + path, {
    method: 'POST',
    headers: hdr(token),
    body: new URLSearchParams(data),
  })
  assert.equal(response.status, expected, path)
  return response.json()
}
const login = async (user) => (await post('login', '', { user, key: keys[user] })).session
async function library(path, token, data) {
  const response = await fetch(app.origin + '/library/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { ...hdr(token), 'content-type': 'application/json' },
    ...(data ? { body: JSON.stringify(data) } : {}),
  })
  assert.equal(response.status, 200, path)
  return response.json()
}
async function browserLogin(user, lang = 'zh') {
  const page = await browser.newPage({
    locale: lang === 'zh' ? 'zh-CN' : 'en-US',
    viewport: { width: 1280, height: 850 },
  })
  await page.goto(app.identity + '/?lang=' + lang)
  await page.locator('[name=user]').fill(user)
  await page.locator('[name=key]').fill(keys[user])
  await page.locator('form[action="/login"] button').click()
  return page
}
async function nav(page, name) {
  const destinations = {
    组织与成员: 'directory',
    'Organization and members': 'directory',
    助手与授权: 'agents',
    管理总览: 'overview',
    用量与预算: 'ledger',
    安全与审计: 'admin-log',
    模型与连接器: 'models',
    客户端与交付: 'packages',
    权限与开通: 'roles',
  }
  const detail = { 管理总览: '查看集团与公司运行概况', 用量与预算: '查看完整对账单', 权限与开通: '成员资格与权限' }
  await openTenantPage(page, destinations[name])
  if (detail[name]) await page.getByRole('button', { name: detail[name], exact: true }).click()
}
async function capture(page, name) {
  if (captures) await page.screenshot({ path: join(captures, name + '.png'), fullPage: true })
}
function directoryVersion() {
  const db = new DatabaseSync(join(root, 'home/workplace.sqlite'), { readOnly: true })
  try {
    return db.prepare("SELECT version FROM units WHERE name='workplace_group_console'").get().version
  } finally {
    db.close()
  }
}
try {
  if (captures) await mkdir(captures, { recursive: true })
  await prepare(root)
  await addGovernanceConnector(root)
  const legacyVersion = process.env.DSH_PHASE_PREVIOUS_DIRECTORY === '3' ? 3 : 1
  const legacyId = randomUUID()
  const legacy = new DatabaseSync(join(root, 'home/workplace.sqlite'))
  try {
    legacy.exec(
      'CREATE TABLE units(name TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT; CREATE TABLE u_workplace_group_console_companies(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT',
    )
    legacy.prepare('INSERT INTO units VALUES(?,?)').run('workplace_group_console', legacyVersion)
    legacy.prepare('INSERT INTO u_workplace_group_console_companies VALUES(?,?)').run(
      'south',
      JSON.stringify({
        revision: 1,
        departments: [{ id: legacyId, name: '总部办公室' }],
        assignments: [],
        releases: [],
        history: [],
      }),
    )
  } finally {
    legacy.close()
  }
  const accountsFile = join(root, 'accounts.json'),
    accounts = JSON.parse(await readFile(accountsFile, 'utf8'))
  for (const user of ['auditor', 'operator']) {
    keys[user] = randomBytes(32).toString('hex')
    accounts.push({ user, org, role: 'member', keyDigest: createHash('sha256').update(keys[user]).digest('hex') })
  }
  keys.hqreview = randomBytes(32).toString('hex')
  accounts.push({
    user: 'hqreview',
    org: 'south',
    role: 'admin',
    keyDigest: createHash('sha256').update(keys.hqreview).digest('hex'),
  })
  await writeFile(accountsFile, JSON.stringify(accounts))
  mapping.delivery = await catalogFiles(root)
  await writeFile(process.env.DSH_WORKPLACE_GROUP_FILE, JSON.stringify(mapping), { mode: 0o600 })
  const observer = join(root, 'observer.yml'),
    overlay = JSON.parse(await readFile(observer, 'utf8'))
  const workerFile = join(root, 'worker.json')
  await writeFile(
    workerFile,
    JSON.stringify({
      provider: 'adapter',
      port: 0,
      pollMs: 500,
      leaseMs: 10000,
      timeoutMs: 8000,
      maxPending: 8,
      maxBodyBytes: 8192,
      maxDelaySeconds: 10,
      metering: {
        priceVersion: 'internal',
        unitsPerJob: 2,
        organizationLimits: { north: 12, south: 8 },
        acceptNewJobs: true,
      },
    }),
  )
  overlay.push({
    insert: [
      {
        id: 'usage-provider',
        name: new URL('../../../cli/tests/profiles/workplace/idle-metering-worker.mjs', import.meta.url).href,
      },
      {
        id: 'usage-ledger',
        name: new URL('../../../../packages/workflow/cloud-execution/lib/index.js', import.meta.url).href,
        required: true,
        config: { settingsFile: workerFile },
      },
    ],
  })
  await writeFile(observer, JSON.stringify(overlay))
  store = await objectServer(root)
  app = await boot(root, store.endpoint, undefined, 'workplace-server', undefined, catalogSettings)
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  const ada = await login('ada'),
    hq = await login('lee'),
    member = await login('sam')
  assert.deepEqual(
    (await post('group-companies', hq)).map((row) => row.org),
    ['south', 'north'],
  )
  await post('group-directory', ada, { org: 'south' }, 403)
  await post('group-directory', member, { org }, 403)
  const policy = await post('set-policy', hq, {
    org,
    revision: '0',
    connectors: '*',
    models: '*',
    maxActiveJobs: '',
    retentionDays: '',
  })
  assert.deepEqual(policy.effective.models, ['library-test text'])
  assert.equal(policy.effective.maxActiveJobs, 3)
  assert.equal(policy.history[0].org, org)
  const page = await browserLogin('ada')
  assert.equal(directoryVersion(), legacyVersion)
  await page.getByRole('heading', { name: '组织概览' }).waitFor()
  await nav(page, '组织与成员')
  await page.locator('[data-create-department][data-parent=""]').click()
  await page.locator('#department-create').getByLabel('部门名称').fill('采购部')
  await page.locator('#department-create').getByRole('button', { name: '新建部门', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '部门已创建' }).waitFor()
  const state = () => post('group-directory', ada, { org })
  const dep = (await state()).departments[0].id
  assert.equal(directoryVersion(), 5)
  await post('group-change', ada, { org, revision: '0', action: 'department', name: '旧表单' }, 409)
  const assignment = page.locator('form:has(input[value="assign"])')
  if (!(await page.locator('.department-manage').evaluate((el) => el.open)))
    await page.locator('.department-manage>summary').click()
  await assignment.locator('select[name=user]').selectOption('sam')
  if (!(await page.locator('.department-manage').evaluate((el) => el.open)))
    await page.locator('.department-manage>summary').click()
  await assignment.locator('select[name=department]').selectOption(dep)
  await assignment.getByRole('button').click()
  const filters = page.locator('form:has(select[name=roleFilter])')
  await page
    .locator('.org-tree')
    .getByRole('button', { name: /^采购部/ })
    .click()
  await page.getByRole('button', { name: '账号状态', exact: true }).click()
  await filters.locator('[name=roleFilter]').selectOption('member')
  await filters.locator('[name=statusFilter]').selectOption('active')
  await filters.getByRole('button').click()
  assert.deepEqual(await page.locator('tbody tr td[data-column=name]').allTextContents(), ['sam'])
  await page.getByRole('button', { name: '账号状态', exact: true }).click()
  await filters.locator('[name=roleFilter]').selectOption('admin')
  await filters.getByRole('button').click()
  await page.getByText('没有符合条件的成员', { exact: true }).waitFor()
  await page.getByRole('button', { name: '清除筛选' }).click()
  assert.deepEqual(await page.locator('tbody tr td[data-column=name]').allTextContents(), ['sam'])
  await page.locator('.org-tree .company-node>form button').click()
  assert.ok((await page.locator('tbody tr').count()) > 1)
  await capture(page, 'organization')
  const document = randomUUID()
  const source = '采购审批须经部门负责人签字。'
  const uploaded = await fetch(app.origin + '/objects/' + document, {
    method: 'PUT',
    headers: { ...hdr(ada), 'content-type': 'application/octet-stream' },
    body: source,
  })
  assert.equal(uploaded.status, 200)
  await library('share', ada, { id: document, name: '采购制度.md' })
  await nav(page, '助手与授权')
  await page.getByLabel('助手名称').fill('采购制度问答')
  await page.getByLabel('版本', { exact: true }).fill('1.0')
  await page.getByRole('button', { name: '提交审批' }).click()
  const pending = (await state()).releases[0]
  assert.equal(pending.status, 'pending')
  await post('group-change', ada, { org, revision: '3', action: 'approve', id: pending.id }, 403)
  const reviewer = await browserLogin('lee')
  await nav(reviewer, '管理总览')
  const request = reviewer.locator('.inbox-row').filter({ hasText: '采购制度问答' })
  await request.getByRole('button', { name: '查看申请' }).click()
  assert.equal(await reviewer.locator('.scope select').inputValue(), org)
  await reviewer.getByRole('heading', { name: '当前申请' }).waitFor()
  await reviewer.getByRole('button', { name: '查看全部分发' }).click()
  await capture(reviewer, 'distribution')
  await reviewer.getByRole('button', { name: '批准发布' }).click()
  assert.equal((await state()).releases[0].status, 'live')
  assert.deepEqual(await post('my-assistants', member), [])
  await post('assistant-source', member, { id: pending.id }, 403)
  await library('permission', ada, { owner: 'ada', scope: document, user: 'sam', role: 'viewer' })
  const invite = (await library('index', member)).invites[0].invite
  await library('accept', member, { invite })
  const seen = await post('assistant-source', member, { id: pending.id })
  assert.equal(seen.text, source)
  assert.equal(seen.revision, 0)
  await library('edit', ada, {
    kind: 'publish',
    owner: 'ada',
    id: document,
    op: randomUUID(),
    base: 0,
    text: '后续资料修订',
  })
  assert.deepEqual(await post('assistant-source', member, { id: pending.id }), seen)
  const agent = await app.teamAgent({
    token: member,
    agent: 'procurement-user-session',
    name: 'read_department_assistant',
    args: { id: pending.id },
    prompt: 'Read the approved procurement source.',
    capture: true,
  })
  assert.equal(agent.failed, false)
  assert.ok(agent.log.includes(source), 'source reaches the model-visible tool result')
  const employee = await browserLogin('sam', 'en')
  await employee.getByRole('button', { name: 'Open source' }).click()
  await employee.getByText(source, { exact: true }).waitFor()
  await employee.getByLabel('Search the approved text').fill('no matching text')
  await employee.getByRole('button', { name: 'Find in source' }).click()
  await employee.getByText('No matching passages.').waitFor()
  await post('group-change', hq, { org, revision: '4', action: 'assign', user: 'sam', department: '' })
  await post('assistant-source', member, { id: pending.id }, 403)
  await employee.getByRole('button', { name: 'Find in source' }).click()
  await employee.getByText('Your account does not have access to this operation.').waitFor()
  await post('group-change', hq, { org, revision: '5', action: 'assign', user: 'sam', department: dep })
  await post('group-change', hq, { org, revision: '6', action: 'withdraw', id: pending.id })
  await post('assistant-source', member, { id: pending.id }, 403)
  await nav(reviewer, '管理总览')
  await capture(reviewer, 'overview')
  await reviewer.setViewportSize({ width: 390, height: 844 })
  await reviewer.emulateMedia({ colorScheme: 'dark' })
  await nav(reviewer, '用量与预算')
  await reviewer.getByText('剩余内部单位').waitFor()
  assert.equal(await reviewer.locator('.tile').filter({ hasText: '剩余内部单位' }).innerText(), '剩余内部单位\n12')
  assert.equal(await reviewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await capture(reviewer, 'mobile-dark')
  await nav(reviewer, '安全与审计')
  await reviewer.getByLabel('操作者账号').fill('lee')
  await reviewer.getByRole('button', { name: '查询审计记录' }).click()
  await reviewer.getByText(/撤回助手分发/).waitFor()
  assert.equal(
    (await post('audit-download', hq, { org, actor: 'lee', result: 'applied' })).directory.every(
      (row) => row.actor === 'lee',
    ),
    true,
  )
  await post('audit-download', member, { org }, 403)
  const auditor = await login('auditor'),
    operator = await login('operator')
  assert.ok((await post('audit-download', auditor, { org })).directory.length)
  await post('audit-download', auditor, { org: 'south' }, 403)
  await post('group-directory', auditor, { org }, 403)
  await post(
    'set-policy',
    auditor,
    { org, revision: '1', models: '*', connectors: '*', maxActiveJobs: '', retentionDays: '' },
    403,
  )
  await post('audit-download', operator, { org }, 403)
  const ops = await browserLogin('operator')
  await ops.getByRole('heading', { name: '部署运维', exact: true }).first().waitFor()
  assert.equal(await ops.locator('aside>nav input[name="screen"][value="admin-log"]').count(), 0)
  await nav(reviewer, '模型与连接器')
  const editor = reviewer.locator('details.model-edit').filter({ hasText: '添加模型' })
  await editor.locator('summary').click()
  for (const [field, value] of Object.entries({
    modelId: 'catalog-test',
    name: '测试模型',
    upstream: 'test',
    base: 'http://127.0.0.1:10000/v1',
  }))
    await editor.locator('[name=' + field + ']').fill(value)
  await editor.locator('[name=anonymous]').check()
  await editor.locator('[name=published]').check()
  await editor.getByRole('button', { name: '保存模型' }).click()
  const matrix = reviewer.locator('#model-matrix')
  assert.equal(await matrix.locator('tbody button').count(), 2)
  const hqCell = matrix.locator('form').filter({ has: reviewer.locator('input[name=org][value=south]') })
  await hqCell.getByRole('button', { name: /未授权/ }).click()
  assert.equal(await reviewer.locator('.scope select').inputValue(), 'south')
  assert.equal(new URL(reviewer.url()).hash, '#company-model-catalog-test')
  await reviewer.locator('#company-models').getByRole('button', { name: '授权给当前公司' }).click()
  await hqCell.getByRole('button', { name: /已授权/ }).waitFor()
  await reviewer.locator('#company-models').getByRole('button', { name: '撤销公司授权' }).click()
  await hqCell.getByRole('button', { name: /未授权/ }).waitFor()
  await nav(page, '模型与连接器')
  assert.equal(await page.locator('#model-matrix').count(), 0)
  await nav(page, '组织与成员')
  const tree = page.locator('.org-tree')
  const pick = (name) => tree.getByRole('button', { name: new RegExp('^' + name) }).click()
  const create = page.locator('#department-create form')
  const addChild = async (name) => {
    await page.getByRole('button', { name: '部门操作 · ' + name, exact: true }).click()
    await page.locator('.department-action-popup:popover-open').getByRole('button', { name: '添加子部门' }).click()
  }
  const subName = '供应商管理与采购交付支持组'
  await pick('采购部')
  await addChild('采购部')
  assert.equal(await create.locator('[name=parentId]').inputValue(), dep)
  await create.locator('[name=name]').fill(subName)
  await create.getByRole('button', { name: '新建部门', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '部门已创建' }).waitFor()
  const child = (await state()).departments.find((row) => row.name === subName)
  assert.equal(child.parentId, dep)
  await pick(subName)
  await addChild(subName)
  await create.locator('[name=name]').fill('交付小组')
  await create.getByRole('button', { name: '新建部门', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '部门已创建' }).waitFor()
  const leaf = (await state()).departments.find((row) => row.name === '交付小组')
  assert.equal(leaf.parentId, child.id)
  if (!(await page.locator('.department-manage').evaluate((el) => el.open)))
    await page.locator('.department-manage>summary').click()
  await assignment.locator('[name=user]').selectOption('sam')
  if (!(await page.locator('.department-manage').evaluate((el) => el.open)))
    await page.locator('.department-manage>summary').click()
  await assignment.locator('[name=department]').selectOption(leaf.id)
  await assignment.getByRole('button').click()
  await pick('采购部')
  assert.deepEqual(await page.locator('.org-directory tbody td[data-column=name]').allTextContents(), ['sam'])
  await page
    .locator('.org-directory table')
    .getByText('采购部 / ' + subName + ' / 交付小组', { exact: true })
    .waitFor()
  const fold = tree.locator('summary').first()
  await fold.focus()
  await page.keyboard.press('Enter')
  assert.equal(await tree.getByRole('button', { name: /^交付小组/ }).count(), 0)
  await page.keyboard.press('Enter')
  await tree.getByRole('button', { name: /^交付小组/ }).waitFor()
  await capture(page, 'department-tree')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await pick('交付小组')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const narrowRoster = page.locator('.org-directory .tablewrap')
  assert.equal(
    await narrowRoster.evaluate((el) => {
      el.scrollLeft = el.scrollWidth
      const scrolled = el.scrollLeft > 0
      el.scrollLeft = 0
      return scrolled
    }),
    true,
  )
  await capture(page, 'department-tree-mobile')
  await pick('尚未分配')
  assert.ok(!(await page.locator('.org-directory tbody td[data-column=name]').allTextContents()).includes('sam'))
  const revision = (await state()).revision
  const move = { org, action: 'move-department', revision: String(revision), id: dep }
  await post('group-change', ada, { ...move, parentId: leaf.id }, 400)
  await post('group-change', ada, { ...move, parentId: dep }, 400)
  await post('group-change', ada, { ...move, parentId: legacyId }, 400)
  await post('group-change', member, { ...move, parentId: '' }, 403)
  await post(
    'group-change',
    ada,
    { org, revision: String(revision), action: 'department', parentId: dep, name: subName },
    409,
  )
  assert.equal((await state()).revision, revision)
  await pick(subName)
  const relocate = page.locator('form:has(input[value="move-department"])')
  assert.equal(await relocate.locator('option[value="' + leaf.id + '"]').count(), 0)
  await page.locator('.department-manage>summary').click()
  await relocate.locator('[name=parentId]').selectOption('')
  await relocate.getByRole('button').click()
  await post('group-change', ada, { ...move, parentId: child.id }, 409)
  await pick('采购部')
  await page.getByText('没有符合条件的成员', { exact: true }).waitFor()
  await pick(subName)
  assert.deepEqual(await page.locator('.org-directory tbody td[data-column=name]').allTextContents(), ['sam'])
  const requestId = randomUUID()
  await post('group-change', ada, {
    org,
    action: 'submit',
    revision: String((await state()).revision),
    requestId,
    title: '层级权限核对',
    version: '2.0',
    department: child.id,
    owner: 'ada',
    document,
  })
  await post('group-change', hq, { org, action: 'approve', revision: String((await state()).revision), id: requestId })
  await post('assistant-source', member, { id: requestId }, 403)
  await post('group-change', ada, {
    org,
    action: 'assign',
    revision: String((await state()).revision),
    user: 'sam',
    department: child.id,
  })
  assert.equal((await post('assistant-source', member, { id: requestId })).name, '采购制度.md')
  await post('group-change', ada, {
    org,
    action: 'assign',
    revision: String((await state()).revision),
    user: 'sam',
    department: leaf.id,
  })
  await post('assistant-source', member, { id: requestId }, 403)
  await verifyPhase({
    root,
    app,
    post,
    ada,
    hq,
    member,
    parent: child.id,
    child: leaf.id,
    document,
    page,
    nav,
    capture,
    password: keys.sam,
  })
  const finalState = await state()
  assert.ok(finalState.history.some((row) => row.action === 'move-department' && row.target === child.id))
  await nav(employee, 'Organization and members')
  assert.equal(await employee.locator('#department-tree').count(), 0)
  await nav(reviewer, '组织与成员')
  await reviewer
    .locator('.org-tree')
    .getByRole('button', { name: /^集团总部/ })
    .click()
  await reviewer
    .locator('.org-tree')
    .getByRole('button', { name: /^总部办公室/ })
    .click()
  assert.equal(
    await reviewer.locator('form:has(select[name=roleFilter]) input[name=departmentFilter]').inputValue(),
    legacyId,
  )
  const enterprise = await verifyEnterprise({
    objects: app.origin,
    library,
    hqreview: await login('hqreview'),
    origin: app.identity,
    browser,
    page: reviewer,
    post,
    nav,
    capture,
    hq,
    east: ada,
    delegate: member,
    parent: child.id,
    child: leaf.id,
    outside: dep,
  })
  await app.close()
  app = undefined
  await store.close()
  store = undefined
  const restored = restoreRoot
  for (const item of ['home', 'objects', 'accounts.json', 'worker.json', 'group.json'])
    await cp(join(root, item), join(restored, item), { recursive: true, verbatimSymlinks: true })
  await writeFile(
    join(restored, 'observer.yml'),
    (await readFile(observer, 'utf8')).replaceAll(workerFile, join(restored, 'worker.json')),
  )
  process.env.DSH_WORKPLACE_GROUP_FILE = join(restored, 'group.json')
  store = await objectServer(restored)
  app = await boot(restored, store.endpoint)
  await post('self', member, {}, 401)
  const after = await post('group-directory', await login('lee'), { org })
  assert.equal(after.revision, finalState.revision)
  assert.equal(after.departments.find((row) => row.id === child.id).parentId, undefined)
  assert.equal(after.departments.find((row) => row.id === leaf.id).parentId, child.id)
  assert.equal(after.assignments.find((row) => row.user === 'sam').department, leaf.id)
  assert.equal(after.releases[0].status, 'withdrawn')
  const restoredHq = await login('lee')
  const restoredEmployee = await post('member-access', restoredHq, { org: 'south', target: 'lin' })
  assert.equal(restoredEmployee.member.entitled, false)
  assert.ok(restoredEmployee.member.firstLogin && restoredEmployee.member.firstCall)
  await post('login', '', { user: 'lin', key: enterprise.password })
  assert.equal(
    (await post('member-access', restoredHq, { org: 'north', target: enterprise.winner })).member.entitled,
    true,
  )
  await app.close()
  app = undefined
  const index = join(mapping.delivery.directory, 'index.json')
  await writeFile(index, (await readFile(index, 'utf8')) + ' ')
  const rejected = await boot(restored, store.endpoint, /Desktop catalog signature validation failed/)
  await rejected.close()
  console.log(
    'PASS U04–U06 published dependency checks, controlled read connector and model run, reconciled retry receipts, private desktop distribution, and rejection of a changed signed index',
  )
  console.log(
    'PASS reviewed provisioning, name collisions, first login, department delegation, last seat, effective model access, same-session withdrawal and account restore',
  )
  console.log(
    'PASS group scopes, company policy ceiling, browser department assignment, distinct reviewer, document ACL, pinned revision, Agent source, transfer and withdrawal, audit, metering, mobile dark layout, independent audit/operations roles, expired delegation and restoration from a stopped backup',
  )
} finally {
  try {
    await browser?.close()
    await app?.close()
  } finally {
    try {
      await store?.close()
    } finally {
      await Promise.all([root, restoreRoot].map((path) => rm(path, { recursive: true, force: true })))
    }
  }
}
