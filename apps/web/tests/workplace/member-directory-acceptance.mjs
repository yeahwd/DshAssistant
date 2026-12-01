/** Real profile acceptance for manual onboarding, department hierarchy and retained modal errors. */
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { boot, keys, objectServer, prepare } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { openTenantPage } from './tenant-navigation.mjs'

const root = await mkdtemp(join(tmpdir(), 'member-directory-')),
  org = 'north'
process.env.DSH_TEST_COLLAB = '1'
process.env.DSH_WORKPLACE_GOVERNANCE = '1'
process.env.DSH_WORKPLACE_GROUP_FILE = join(root, 'group.json')
let app, store, browser, page
async function post(path, token, data = {}, expected = 200) {
  const response = await fetch(app.identity + '/api/' + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: new URLSearchParams(data),
  })
  assert.equal(response.status, expected, path)
  return response.json()
}
const login = async (user) => (await post('login', '', { user, key: keys[user] })).session
const capture = async (name) => {
  if (process.env.DSH_GROUP_CAPTURE)
    await page.screenshot({ path: join(process.env.DSH_GROUP_CAPTURE, 'directory-' + name + '.png') })
}
try {
  await prepare(root)
  await writeFile(
    process.env.DSH_WORKPLACE_GROUP_FILE,
    JSON.stringify({
      name: '青岚集团',
      headquarters: 'south',
      administrators: ['lee'],
      companies: [
        { org, name: '华东公司' },
        { org: 'south', name: '集团总部' },
      ],
    }),
  )
  store = await objectServer(root)
  app = await boot(root, store.endpoint)
  let admin = await login('ada')
  const employee = await login('sam'),
    state = () => post('group-directory', admin, { org })
  const change = async (fields) => post('group-change', admin, { org, revision: (await state()).revision, ...fields })
  const extra = { org, operation: 'import', department: '', rows: Array.from({ length: 21 }, (_, i) => 'paging.' + i + '\t分页成员 ' + i).join('\n') }
  await post('enterprise-apply', admin, { ...extra, review: (await post('enterprise-preview', admin, extra)).review, reason: 'Pagination acceptance' })
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(app.identity + '/?lang=zh')
  await page.locator('form[action="/login"] [name=user]').fill('ada')
  await page.locator('form[action="/login"] [name=key]').fill(keys.ada)
  await page.locator('form[action="/login"] button').click()
  await openTenantPage(page, 'directory')
  assert.equal(await page.locator('.directory-table tbody tr:visible').count(), 20)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  assert.equal(await page.locator('.directory-table tbody tr:visible').count(), 3)
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  const workspace = page.locator('.org-layout')
  await page.getByRole('button', { name: '收起部门树', exact: true }).click()
  assert.equal(await workspace.evaluate(el => el.classList.contains('tree-collapsed')), true)
  await page.getByRole('button', { name: '展开部门树', exact: true }).click()
  assert.deepEqual(await page.locator('.directory-table th:visible').allTextContents(), ['', '姓名', '部门', '手机号', '邮箱', '账号状态', '操作'])
  await page.getByRole('button', { name: '列设置', exact: true }).click()
  await page.locator('#directory-columns').getByLabel('角色', { exact: true }).check()
  assert.equal(await page.locator('th[data-column=role]').isVisible(), true)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#directory-columns').isVisible(), false)
  await page.getByRole('checkbox', { name: '选择本页全部成员', exact: true }).check()
  await page.getByRole('button', { name: '批量操作', exact: true }).click()
  const exportPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出所选成员', exact: true }).click()
  const exported = await exportPromise
  const csv = await readFile(await exported.path(), 'utf8')
  assert.match(csv, /姓名/)
  assert.match(csv, /ada/)
  assert.match(csv, /sam/)
  assert.equal(csv.trim().split('\r\n').length, 21)
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  assert.equal(await page.getByRole('checkbox', { name: '选择本页全部成员', exact: true }).isChecked(), false)
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  assert.equal(await page.getByRole('checkbox', { name: '选择本页全部成员', exact: true }).isChecked(), true)
  await page.keyboard.press('Escape')
  const create = page.locator('#department-create'),
    member = page.locator('#member-dialog'),
    deletion = page.locator('#department-delete')
  const node = async (name) => page.getByRole('button', { name: '部门操作 · ' + name, exact: true }).click()
  const createDepartment = async (name, parent) => {
    if (parent) {
      await node(parent)
      await page.locator('.department-action-popup:popover-open').getByRole('button', { name: '添加子部门' }).click()
    } else await page.locator('[data-create-department][data-parent=""]').click()
    await create.getByLabel('部门名称').fill(name)
    await create.getByRole('button', { name: '新建部门', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '部门已创建' }).waitFor()
    return (await state()).departments.find((d) => d.name === name)
  }
  const parent = await createDepartment('研发中心'),
    child = await createDepartment('产品部', '研发中心'),
    leaf = await createDepartment('设计小组', '产品部')
  assert.equal(child.parentId, parent.id)
  assert.equal(leaf.parentId, child.id)
  await node('研发中心')
  await page.locator('.department-action-popup:popover-open').getByRole('button', { name: '添加子部门' }).click()
  await create.getByLabel('部门名称').fill('产品部')
  await create.getByRole('button', { name: '新建部门', exact: true }).click()
  await create.getByRole('alert').filter({ hasText: '已存在' }).waitFor()
  assert.equal(await create.getByLabel('部门名称').inputValue(), '产品部')
  await page.keyboard.press('Escape')
  assert.equal(await create.isVisible(), false)
  await change({ action: 'assign', user: 'sam', department: parent.id })
  await page
    .locator('.org-tree')
    .getByRole('button', { name: /^产品部 ·/ })
    .click()
  await page.getByRole('button', { name: '添加成员', exact: true }).click()
  assert.equal(await member.locator('input[name=department]:checked').inputValue(), child.id)
  assert.equal(
    await member.getByRole('textbox', { name: '姓名', exact: true }).evaluate((el) => el === document.activeElement),
    true,
  )
  const expected = new URL('./expected/member-dialog.txt', import.meta.url),
    snapshot = await member.ariaSnapshot()
  if (process.env.DSH_UPDATE_DIRECTORY_EXPECTED === '1') {
    await mkdir(new URL('./expected/', import.meta.url), { recursive: true })
    await writeFile(expected, snapshot + '\n')
  }
  assert.equal(snapshot + '\n', await readFile(expected, 'utf8'))
  const picker=member.locator('.member-department-picker')
  await picker.locator('summary').click()
  await picker.getByRole('searchbox').fill('设计')
  assert.equal(await picker.locator('.member-department-option:visible').count(),1)
  await picker.getByRole('radio',{name:'设计小组',exact:true}).check()
  assert.equal(await member.locator('input[name=department]:checked').inputValue(),leaf.id)
  await picker.locator('summary').click()
  await picker.getByRole('searchbox').fill('产品部')
  await page.keyboard.press('Escape')
  assert.equal(await picker.evaluate(el=>el.open),false)
  assert.equal(await member.isVisible(),true)
  await picker.locator('summary').click()
  await picker.getByRole('radio',{name:'产品部',exact:true}).check()
  await page.mouse.click(10,10)
  assert.equal(await member.isVisible(),false)
  assert.equal(await page.locator('[data-open-member]').evaluate(el=>el===document.activeElement),true)
  await page.getByRole('button',{name:'添加成员',exact:true}).click()
  const drawerBounds = await member.boundingBox()
  assert.equal(Math.round(drawerBounds.x + drawerBounds.width), 1440)
  assert.equal(Math.round(drawerBounds.height), 1000)
  assert.equal(Math.round(drawerBounds.width), 544)
  await capture('add-member')
  await member.getByRole('button', { name: '添加成员', exact: true }).click()
  await member.getByText('请填写姓名，最多 64 个字符', { exact: true }).waitFor()
  await member.getByRole('textbox', { name: '姓名', exact: true }).fill('林青')
  await member.getByLabel('登录用户名', { exact: true }).fill('lin')
  await member.getByLabel('手机号', { exact: true }).fill('13800000000')
  await member.getByLabel('邮箱', { exact: true }).fill('lin@example.test')
  await member.locator('.member-more>summary').click()
  await member.getByLabel('用户 ID', { exact: true }).fill('EMP-001')
  await member.getByLabel('工号', { exact: true }).fill('Q-1024')
  await member.getByLabel('职位', { exact: true }).fill('产品经理')
  await member.getByLabel('入职时间', { exact: true }).fill('2026-11-01')
  const requestId = await member.locator('[name=requestId]').inputValue()
  await page.route(
    '**/api/member-create',
    async (route) => {
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      await route.abort('failed')
    },
    { times: 1 },
  )
  await member.getByRole('button', { name: '添加成员', exact: true }).click()
  await member.getByRole('alert').filter({ hasText: '结果暂时无法确认' }).waitFor()
  assert.equal(await member.getByRole('textbox', { name: '姓名', exact: true }).inputValue(), '林青')
  await capture('retained-member')
  await member.getByRole('button', { name: '添加成员', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '成员已添加' }).waitFor()
  const journal = await post('audit-download', admin, { org })
  const events = journal.access.filter((row) => row.details?.requestId === requestId)
  assert.equal(events.length, 1)
  const created = (await post('member-access', admin, { org, target: events[0].target })).member
  assert.equal((await state()).roster.filter((row) => row.user === created.user).length, 1)
  assert.equal(created.details.userId, 'EMP-001')
  assert.equal(created.details.phone, '+8613800000000')
  assert.equal(created.entitled, false)
  assert.equal(
    (await post('audit-download', admin, { org })).access.filter((row) => row.details?.requestId === requestId).length,
    1,
  )
  await capture('member-added')
  await page.getByRole('status').getByRole('button', { name: '查看成员', exact: true }).click()
  await page.getByText('Q-1024', { exact: true }).waitFor()
  await page.getByText('产品经理', { exact: true }).waitFor()
  const temporary = randomBytes(16).toString('hex'),
    password = randomBytes(24).toString('hex')
  const reset = { org, operation: 'password', target: created.user, reason: 'Acceptance' }
  const review = (await post('enterprise-preview', admin, reset)).review
  await post('enterprise-apply', admin, { ...reset, review, password: temporary })
  await post('activate', '', { user: 'LIN@example.test', temporary, password })
  const person = (await post('login', '', { user: '+8613800000000', key: password })).session
  await post('member-create', person, { org }, 403)
  await post('member-create', admin, { org: 'south' }, 403)
  await post(
    'group-change',
    employee,
    { org, revision: (await state()).revision, action: 'delete-department', id: leaf.id },
    403,
  )
  await post('group-change', admin, { org: 'south', revision: 0, action: 'delete-department', id: leaf.id }, 403)
  await openTenantPage(page, 'directory')
  await page
    .locator('.org-tree')
    .getByRole('button', { name: /^研发中心 ·/ })
    .click()
  assert.match(await page.locator('.org-directory .tablewrap').first().innerText(), /林青/)
  await page.getByLabel('是否仅查看直属成员', { exact: true }).selectOption('yes')
  await page.locator('.directory-total').filter({ hasText: '1' }).waitFor()
  assert.doesNotMatch(await page.locator('.org-directory .tablewrap').first().innerText(), /林青/)
  await node('研发中心')
  await page.locator('.department-action-popup:popover-open').getByRole('button', { name: '查看详情' }).click()
  const facts = await page.locator('.department-facts').innerText()
  assert.match(facts, /部门人数\s+1/)
  assert.match(facts, /直属子部门\s+1/)
  assert.deepEqual(await page.locator('.department-child-list button').allTextContents(), ['产品部'])
  await capture('department-detail')
  await page.locator('.department-child-list').getByRole('button', { name: '产品部', exact: true }).click()
  assert.match(await page.locator('.org-directory .tablewrap').first().innerText(), /林青/)
  assert.deepEqual(await page.locator('.department-child-list button').allTextContents(), ['设计小组'])
  await page.locator('[data-edit-member]').click()
  await member.getByRole('heading', { name: '编辑成员', exact: true }).waitFor()
  assert.equal(await member.getByLabel('用户 ID', { exact: true }).getAttribute('readonly'), '')
  await member.locator('.member-more>summary').click()
  await member.getByLabel('职位', { exact: true }).fill('高级产品经理')
  await member.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '成员信息已保存' }).waitFor()
  assert.equal((await post('member-access', admin, { org, target: created.user })).member.details.position, '高级产品经理')
  await post('login', '', { user: 'lin@example.test', key: password })
  const deleteDepartment = async (name) => {
    await node(name)
    await page.locator('.department-action-popup:popover-open').getByRole('button', { name: '删除部门' }).click()
    await deletion.getByRole('button', { name: '确认删除' }).click()
  }
  await deleteDepartment('研发中心')
  await deletion.getByRole('alert').filter({ hasText: '下级子部门' }).waitFor()
  await capture('delete-blocked')
  await page.keyboard.press('Escape')
  await deleteDepartment('设计小组')
  await page.getByRole('status').filter({ hasText: '部门已删除' }).waitFor()
  assert.equal(
    (await state()).departments.some((d) => d.id === leaf.id),
    false,
  )
  await deleteDepartment('产品部')
  await deletion.getByRole('alert').filter({ hasText: '成员' }).waitFor()
  await page.keyboard.press('Escape')
  await change({ action: 'assign', user: created.user, department: parent.id })
  await deleteDepartment('产品部')
  await deletion.getByRole('alert').filter({ hasText: '组织信息已更新' }).waitFor()
  await deletion.getByRole('button', { name: '刷新组织架构' }).click()
  await deleteDepartment('产品部')
  await page.getByRole('status').filter({ hasText: '部门已删除' }).waitFor()
  const resource = await createDepartment('平台配置部')
  await post('tenant-change', admin, {
    org,
    version: 0,
    operation: 'save',
    kind: 'instructions',
    name: '目录验收',
    body: '处理测试数据',
    department: resource.id,
  })
  await openTenantPage(page, 'instructions')
  const publish = page
    .locator('main form[action="/tenant-change"]')
    .filter({ has: page.locator('input[value="publish"]') })
  await publish.getByRole('button').click()
  await openTenantPage(page, 'directory')
  const before = (await state()).revision
  assert.equal(
    (await post('group-change', admin, { org, revision: before, action: 'delete-department', id: resource.id }, 409))
      .reason,
    'references',
  )
  assert.equal((await state()).revision, before)
  await page
    .locator('.org-tree')
    .getByRole('button', { name: /^研发中心 ·/ })
    .click()
  await page.getByRole('button', { name: '添加成员', exact: true }).click()
  for (const width of [781, 780]) {
    await page.setViewportSize({ width, height: 900 })
    const layout = await page.evaluate(() => ({
      viewport: innerWidth,
      pageWidth: document.documentElement.scrollWidth,
      headerBottom: document.querySelector('.top').getBoundingClientRect().bottom,
      contentTop: document.querySelector('main').getBoundingClientRect().top,
      badgeHeight: document.querySelector('.beta').getBoundingClientRect().height,
    }))
    assert.ok(layout.pageWidth <= layout.viewport)
    assert.ok(layout.contentTop >= layout.headerBottom)
    assert.ok(layout.badgeHeight <= 20)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const box = await member.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 390)
  await capture('member-mobile-dark')
  await page.keyboard.press('Escape')
  assert.equal(await member.isVisible(), false)
  await node('研发中心')
  await page.locator('.department-action-popup:popover-open').getByRole('button', { name: '查看详情' }).click()
  await capture('department-mobile-dark')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.emulateMedia({ colorScheme: 'light' })
  await node('研发中心')
  await page.getByRole('heading',{name:'组织架构',exact:true}).first().click()
  assert.equal(await page.locator('.department-action-popup:popover-open').count(),0)
  await node('研发中心')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.department-action-popup:popover-open').count(),0)
  assert.deepEqual(errors, [])
  await browser.close()
  browser = undefined
  await app.close()
  app = undefined
  app = await boot(root, store.endpoint)
  admin = await login('ada')
  assert.equal(
    (await state()).departments.some((d) => d.id === child.id),
    false,
  )
  assert.equal(
    (await post('member-access', admin, { org, target: created.user })).member.details.employeeNumber,
    'Q-1024',
  )
  await post('login', '', { user: 'lin@example.test', key: password })
  console.log(
    'Passed member modal fields, retained validation, interrupted retry, login aliases, company scope, direct counts, subdepartment details, guarded deletion, mobile dark layout and restart persistence.',
  )
} catch (error) {
  if (page && !page.isClosed()) await capture('failure')
  throw error
} finally {
  await browser?.close()
  await app?.close()
  await store?.close()
  await rm(root, { recursive: true, force: true })
}
