/** Touch-browser emulation over real HTTPS, workplace identities, S3, SQLite and Docker. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, devices } from 'playwright'
import { bucket, digest, keys } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { amended, libraryName, mobileWorkplace, seedLibrary } from './mobile-fixture.mjs'
import { mobileRequest, startMobileProxy } from './mobile-proxy.mjs'

const capture = process.env.DSH_TEST_MOBILE_EVIDENCE
const filename = 'agenda.txt',
  title = 'Count agenda items'
const bytes = Buffer.from('Review the agenda\nSend updates\n')
const report = bytes.length + ' 2 5 ' + digest(bytes)
const results = []
let workplace, proxy, browser, context, page
process.env.DSH_TEST_COLLAB = '1'

function pass(message) {
  results.push(message)
  console.log('PASS ' + message)
}
async function shot(name) {
  if (capture) {
    await mkdir(capture, { recursive: true })
    await page.screenshot({ path: join(capture, 'mobile-' + name + '.png'), animations: 'disabled' })
  }
}
async function until(check, reason) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (await check()) return
    await delay(80)
  }
  throw new Error(reason)
}
async function openProxy(label) {
  const root = join(workplace.root, label)
  await mkdir(root)
  proxy = await startMobileProxy({ root, jobs: workplace.app.jobs })
  const get = (path, headers = {}) => mobileRequest(proxy.origin + path, proxy.ca, { headers, servername: 'localhost' })
  const shell = await get('/mobile', { origin: proxy.origin })
  assert.equal(shell.status, 200)
  assert.equal(shell.authorized, true)
  assert.equal((await get('/mobile', { host: 'other.example' })).status, 403)
  assert.equal((await get('/mobile/login', { origin: 'https://other.example' })).status, 403)
  for (const path of ['/jobs', '/objects/', '/library/index']) assert.equal((await get(path)).status, 403, path)
}
async function login(user) {
  await page.goto(proxy.origin + '/mobile?lang=en')
  const form = page.locator('#login')
  await form.locator('[name=user]').fill(user)
  await form.locator('[name=key]').fill(keys[user])
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === '/mobile/login' && r.request().method() === 'POST'),
    form.locator('button').tap(),
  ])
  assert.equal(response.status(), 200)
  await page.locator('#home').waitFor()
  return (await response.json()).token
}
const privatePath = (state) => '/mobile/library?' + new URLSearchParams({ owner: 'sam', id: state.privateId })
const request = async (token, path, method = 'GET', body) =>
  context.request.fetch(proxy.origin + path, { method, headers: { authorization: 'Bearer ' + token }, data: body })
async function profile(token) {
  return (await (await request(token, '/mobile/jobs')).json()).items
}
async function layout() {
  const dimensions = await page.evaluate(() => ({
    viewport: innerWidth,
    page: document.documentElement.scrollWidth,
    touch: navigator.maxTouchPoints,
  }))
  assert.ok(dimensions.touch > 0)
  assert.ok(dimensions.page <= dimensions.viewport, JSON.stringify(dimensions))
}
async function libraryProposal(member, token) {
  await page.locator('#library-link').tap()
  const doc = page.locator('#library-files button').filter({ hasText: libraryName })
  await doc.tap()
  const row = page.locator('#proposals [data-suggestion]').filter({ hasText: 'sam' })
  const accept = row.getByRole('button', { name: /accept|apply/i })
  await accept.tap()
  const decision = page.locator('#decision')
  await decision.waitFor()
  const summary = await decision.innerText()
  for (const expected of [libraryName, 'sam', amended.trim()]) assert.ok(summary.includes(expected), expected)
  assert.match(summary, /version|revision/iu)
  assert.match(summary, /publish the following text as the next version/iu)
  await decision.scrollIntoViewIfNeeded()
  await shot('team-review')
  await page.locator('#cancel-decision').tap()
  assert.equal(workplace.document(member.id).versions.length, 1)
  const denied = await request(member.editor, '/mobile/library/review', 'POST', {
    owner: 'ada',
    id: member.id,
    op: randomUUID(),
    suggestion: member.suggestion,
    accept: true,
  })
  assert.equal(denied.status(), 403)
  await accept.tap()
  await page.locator('#confirm-decision').tap()
  await until(() => workplace.document(member.id).versions.length === 2, 'Accepted library revision missing')
  const durable = workplace.document(member.id)
  assert.equal(durable.versions.at(-1).text, amended)
  assert.equal(durable.suggestions[0].reviewer, 'ada')
  await until(
    async () => (await page.locator('#document-text').textContent()).trim() === amended.trim(),
    'Reviewed document not refreshed',
  )
  const list = await (await request(token, '/mobile/library')).json()
  assert.ok(!list.items.some((doc) => doc.id === member.privateId))
  assert.equal((await request(token, privatePath(member))).status(), 404)
  await layout()
  pass(
    'team navigation, named target and reviewer confirmation; cancellation and editor refusal preserved the pending revision; acceptance persisted',
  )
}
try {
  workplace = await mobileWorkplace()
  const member = await seedLibrary(workplace.app)
  await openProxy('mobile-edge')
  pass('trusted HTTPS served the same-origin mobile page and denied a foreign host, foreign origin and private routes')
  browser = await chromium.launch()
  context = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    locale: 'en-US',
    reducedMotion: 'reduce',
    ignoreHTTPSErrors: true,
  })
  page = await context.newPage()
  page.setDefaultTimeout(11000)
  const token = await login('ada')
  const version = browser.version()
  assert.equal((await profile(token)).length, 0)
  await page.locator('#desktop-help').waitFor()
  assert.match(await page.locator('#desktop-help').innerText(), /desktop/iu)
  await layout()
  await shot('empty')
  const form = page.locator('#task'),
    input = form.locator('[name=title]')
  await input.tap()
  await input.fill(title)
  await page.setViewportSize({ width: 390, height: 475 })
  assert.ok(await input.evaluate((el) => el === document.activeElement))
  await layout()
  const devtools = await context.newCDPSession(page)
  await devtools.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 })
  await until(() => page.evaluate(() => visualViewport.scale > 1.4), 'Page zoom did not change')
  assert.equal(await input.inputValue(), title)
  await devtools.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await page.setViewportSize({ width: 390, height: 844 })
  await form.locator('[name=file]').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: bytes })
  const objectCount = workplace.objects().length
  await form.locator('button[type=submit]').tap()
  const review = page.locator('#review')
  await review.waitFor()
  const operation = await review.innerText()
  for (const expected of [filename, title]) assert.ok(operation.includes(expected), expected)
  assert.match(operation, /worker|server/iu)
  assert.match(operation, /count|statistic/iu)
  assert.deepEqual(workplace.jobs(), [])
  assert.equal(workplace.objects().length, objectCount)
  await layout()
  const expectedReview = new URL('../expected/workplace-mobile-task-review.expected.md', import.meta.url)
  const reviewSnapshot = (await review.ariaSnapshot()) + '\n'
  if (process.env.DSH_SNAPSHOT === 'refresh') await writeFile(expectedReview, reviewSnapshot)
  else assert.equal(reviewSnapshot, await readFile(expectedReview, 'utf8'))
  await shot('task-review')
  await page.locator('#cancel-review').tap()
  assert.deepEqual(workplace.jobs(), [])
  assert.equal(workplace.objects().length, objectCount)
  await form.locator('button[type=submit]').tap()
  const [submitted] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.startsWith('/mobile/jobs/'),
    ),
    page.locator('#confirm').tap(),
  ])
  assert.equal(submitted.status(), 200)
  const { id } = await submitted.json()
  await until(() => workplace.jobs().find((j) => j.id === id)?.state === 'succeeded', 'Docker job did not complete')
  assert.equal(workplace.jobs().length, 1)
  assert.equal(workplace.jobs()[0].textHash, digest(bytes))
  assert.equal(workplace.jobs()[0].report.trim(), report)
  const object = workplace.objects().find((o) => o.id === id)
  assert.equal(object.sha256, digest(bytes))
  assert.equal(object.owner, 'ada')
  assert.equal(object.org, 'north')
  const bucketPath = join(workplace.root, 'objects', bucket)
  const [prefix] = await readdir(bucketPath)
  assert.ok(prefix)
  assert.deepEqual(await readFile(join(bucketPath, prefix, 'north', id)), bytes)
  const history = page.locator('#history [data-job]').filter({ hasText: title })
  await history.getByRole('button').tap()
  await until(
    async () => (await page.locator('#report').innerText()).trim() === report,
    'Page result differs from Docker report',
  )
  assert.equal((await (await request(token, '/jobs/' + id + '/result')).text()).trim(), report)
  assert.equal((await request(member.editor, '/jobs/' + id + '/result')).status(), 404)
  await page.reload()
  await history.waitFor()
  await history.getByRole('button').tap()
  await until(
    async () => (await page.locator('#report').innerText()).trim() === report,
    'History could not reopen result',
  )
  await layout()
  await shot('history')
  pass(
    'touch Chromium, editable narrow viewport and 150% zoom; cancelled review made zero uploads; confirmation stored exact bytes in S3 and ran one Docker job; authorized result persisted after reload',
  )
  await context.setOffline(true)
  await until(
    async () =>
      /offline|reconnect|unavailable|connection|connectivity/iu.test(await page.locator('#status').innerText()),
    'Offline condition was not visible',
  )
  await shot('offline')
  await devtools.send('Page.setWebLifecycleState', { state: 'frozen' })
  await devtools.send('Page.setWebLifecycleState', { state: 'active' })
  await context.setOffline(false)
  await page.locator('#refresh').tap()
  await history.waitFor()
  assert.equal((await profile(token)).length, 1)
  pass('offline state, browser freeze/resume and reconnect recovered the same history')
  await libraryProposal(member, token)
  await page.goto(proxy.origin + '/mobile?lang=zh')
  await page.getByRole('heading', { name: '创建任务' }).waitFor()
  await input.fill('统计会议议程')
  await form.locator('[name=file]').setInputFiles({ name: '会议议程.txt', mimeType: 'text/plain', buffer: bytes })
  await form.locator('button[type=submit]').tap()
  await page.getByRole('heading', { name: '核对任务' }).waitFor()
  await page.getByRole('button', { name: '批准并提交' }).waitFor()
  assert.ok((await review.innerText()).includes('会议议程.txt'))
  await layout()
  await shot('task-review-zh')
  await page.locator('#cancel-review').tap()
  assert.equal(workplace.jobs().length, 1)
  await proxy.close()
  proxy = undefined
  await workplace.restartWithShortLogin()
  await openProxy('expiry-edge')
  const expiring = await login('ada')
  await history.waitFor()
  const res = await request(expiring, '/jobs/' + id + '/result')
  assert.equal(res.status(), 200)
  await history.getByRole('button').tap()
  await until(
    async () => (await page.locator('#report').innerText()).trim() === report,
    'Restart did not restore result',
  )
  await devtools.send('Page.setWebLifecycleState', { state: 'frozen' })
  await until(
    async () => (await request(expiring, '/mobile/session')).status() === 401,
    'Real organization login did not expire',
  )
  await devtools.send('Page.setWebLifecycleState', { state: 'active' })
  await page.locator('#login').waitFor()
  assert.ok(await page.locator('#home').isHidden())
  assert.equal((await page.locator('#report').textContent()).trim(), '')
  assert.equal(await page.locator('#history [data-job]').count(), 0)
  assert.equal(
    await page.evaluate((t) => JSON.stringify({ ...sessionStorage, ...localStorage }).includes(t), expiring),
    false,
  )
  assert.equal((await request(expiring, '/jobs/' + id + '/result')).status(), 401)
  await shot('expired')
  await login('ada')
  await history.waitFor()
  assert.equal(workplace.jobs().length, 1)
  pass(
    'expired login cleared protected results and token; fresh login recovered the existing task after profile restart',
  )
  if (capture)
    await writeFile(
      join(capture, 'mobile-receipts.json'),
      JSON.stringify(
        {
          browser: version,
          environment: 'macOS Chromium with emulated touch, viewport, zoom and lifecycle',
          transport: 'HTTPS through Apache to the private worker',
          realDevicesTested: [],
          softKeyboardTested: false,
          tasks: workplace.jobs().length,
          taskId: id,
          inputSha256: digest(bytes),
          workerReport: report,
          acceptedSuggestions: workplace.document(member.id).suggestions.filter((item) => item.state === 'accepted')
            .length,
          documentVersions: workplace.document(member.id).versions.length,
          reviewLanguages: ['en', 'zh'],
          results,
        },
        null,
        2,
      ) + '\n',
    )
} finally {
  try {
    await browser?.close()
  } finally {
    try {
      await proxy?.close()
    } finally {
      await workplace?.close()
    }
  }
}
