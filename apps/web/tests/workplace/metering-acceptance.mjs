import { createHmac, randomBytes } from 'node:crypto'
/** Compare user-visible units with isolated Docker output, SQLite and one model stream. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import YAML from 'js-yaml'
import { bucket, keys, digest, query } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { mobileWorkplace } from './mobile-fixture.mjs'

const live = Boolean(process.env.DSH_TEST_MINIMAX_FILE), capture = process.env.DSH_TEST_METERING_EVIDENCE
const callbackKey = randomBytes(32)
const metering = { priceVersion: 'trial-v1', unitsPerJob: 2, organizationLimits: { north: 2, south: 1 }, acceptNewJobs: true }
const session = 'metering-review'
let site, browser, page
async function until(read, message, timeout = 30_000) {
  const end = Date.now() + timeout
  do {
    const value = await read()
    if (value) return value
    await delay(120)
  } while (Date.now() < end)
  throw new Error(message)
}
async function configure(root) {
  const settingsFile = join(root, 'worker.json'), settings = JSON.parse(await readFile(settingsFile,'utf8'))
  settings.metering.receiptKeyFile = join(root, 'test-payment-key')
  await writeFile(settings.metering.receiptKeyFile,callbackKey,{mode:0o600})
  await writeFile(settingsFile,JSON.stringify(settings))
  const file = join(root, 'observer.yml'), overlay = JSON.parse(await readFile(file, 'utf8'))
  const cwd = join(root, 'empty-project')
  await mkdir(cwd)
  if (live) {
    const key = YAML.load(await readFile(process.env.DSH_TEST_MINIMAX_FILE, 'utf8')).refs?.MINIMAX_CN_API_KEY
    assert.ok(typeof key === 'string' && key.length > 0, 'MiniMax reference unavailable')
    process.env.MINIMAX_CN_API_KEY = key
    overlay.unshift({ id: 'llm-pi-ai', config: { providers: { 'minimax-cn': { apiKeyEnv: 'MINIMAX_CN_API_KEY' } } } })
  }
  overlay.unshift({ id: 'session-title-llm', disabled: true })
  overlay.push({ insert: [{ id: 'test-model-meter', required: true,
    name: new URL('../../../cli/tests/profiles/workplace/metering-model.mjs', import.meta.url).href,
    config: { live, result: join(root, 'observed.json'), key: keys.sam, cwd } }] })
  await writeFile(file, JSON.stringify(overlay))
}
async function call(token, path, method = 'GET', data) {
  return fetch(site.app.jobs + path, { method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: data && JSON.stringify(data), signal: AbortSignal.timeout(8000) })
}
async function json(token, path, method, data) {
  const response = await call(token, path, method, data)
  assert.equal(response.status, 200, path)
  return response.json()
}
async function login(user) {
  return (await json('', '/mobile/login', 'POST', { user, key: keys[user] })).token
}
async function webLogin() {
  await page.goto(site.app.jobs + '/mobile?lang=zh')
  await page.locator('[name=user]').fill('sam')
  await page.locator('[name=key]').fill(keys.sam)
  await page.locator('#login button').click()
  await page.locator('#usage-link').click()
}
async function shot(name) {
  if (capture) await page.screenshot({ path: join(capture, name + '.png'), animations: 'disabled' })
}
const path = id => '/jobs/' + id
const pass = text => console.log('PASS ' + text)
try {
  site = await mobileWorkplace({ metering, prepareProfile: configure, pollMs: 250 })
  let sam = await login('sam'), ada = await login('ada'), lee = await login('lee')
  const statement = () => json(sam, '/mobile/usage')
  assert.deepEqual((await statement()).items, [])
  browser = await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM })
  page = await browser.newPage({ viewport: { width: 390, height: 820 } })
  await webLogin()
  await page.getByText('暂无已计量任务。').waitFor()
  await shot('empty')
  const event = {provider:'fixture',event:'p1',order:'order1',kind:'payment',user:'sam',org:'north',amountMinor:125,currency:'CNY'}
  const signed = (body, key = callbackKey) => fetch(site.app.jobs + '/mobile/usage/payment-events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dsh-signature': createHmac('sha256', key).update(body).digest('hex') },
    body,
  })
  const notice = (data, key) => signed(JSON.stringify(data), key)
  assert.equal((await signed('{')).status, 400)
  assert.equal((await notice(event,randomBytes(32))).status,403)
  assert.equal((await notice({...event,kind:'refund',event:'r1'})).status,200)
  assert.deepEqual(await Promise.all([notice(event),notice(event)].map(async p=>(await p).status)),[200,200])
  assert.equal((await notice({...event,amountMinor:126})).status,409)
  assert.equal((await notice({...event,order:'order2',user:'lee'})).status,409)
  assert.equal((await statement()).payments.length,2)
  assert.deepEqual((await json(lee,'/mobile/usage')).payments,[])
  assert.equal((await statement()).remaining,2)
  await page.locator('#refresh').click(); await page.getByText(/收到付款回执.*order1/).waitFor()
  pass('Signed local payment and refund notices, concurrent duplicate suppression, conflicts, account isolation and unchanged allowance')
  const id = randomUUID(), text = 'Count these words.\n', input = { text, delaySeconds: 3 }
  await Promise.all([json(sam, path(id), 'PUT', input), json(sam, path(id), 'PUT', input)])
  assert.equal((await call(ada, path(randomUUID()), 'PUT', input)).status, 429)
  await page.locator('#refresh').click()
  await page.locator('#unit-entries').getByText(/已预占 2/u).waitFor()
  await shot('reserved')
  const final = await until(async () => {
    const record = (await statement()).items.find(item => item.id === id)
    return record?.state === 'settled' && record
  }, 'Job did not settle')
  assert.equal(final.unitsInUse, 2)
  const response = await call(sam, path(id) + '/result')
  assert.equal(response.status, 200)
  const report = await response.text()
  assert.equal(report, Buffer.byteLength(text) + ' 1 3 ' + digest(text) + '\n')
  assert.equal(digest(report), final.reportSha256)
  assert.equal(site.jobs().find(x => x.id === id).report, report)
  const published = await json(sam, path(id) + '/publish', 'POST')
  assert.equal(published.sha256, final.reportSha256)
  await page.locator('#refresh').click()
  await page.locator('#unit-entries').getByText(/已结算 2/u).waitFor()
  await shot('settled')
  assert.deepEqual((await json(ada, '/mobile/usage')).items, [])
  assert.equal((await call(sam, '/mobile/usage/refund', 'POST', { owner: 'sam', id })).status, 403)
  assert.equal((await call(lee, '/mobile/usage/refund', 'POST', { owner: 'sam', id })).status, 404)
  pass('One reservation across concurrent retries; settled digest matches Docker result bytes and independent SQLite row')
  await Promise.all([1, 2].map(() => json(ada, '/mobile/usage/refund', 'POST', { owner: 'sam', id })))
  const credited = await statement()
  assert.equal(credited.remaining, 2)
  assert.equal(credited.items[0].refund.by, 'ada')
  assert.equal(credited.items[0].settledAt, final.settledAt)
  assert.equal(credited.items[0].state, 'refunded')
  pass('Organization allowance enforced across accounts; cross-account reads, non-admin refund and foreign refund refused')
  const failed = randomUUID()
  await json(sam, path(failed), 'PUT', { text: 'Disposable node loss', delaySeconds: 25 })
  const row = await until(async () => site.jobs().find(r => r.id === failed && r.heartbeatAt), 'Worker has no heartbeat')
  const docker = (...args) => promisify(execFile)('docker', ['--host', 'unix://' + process.env.DSH_TEST_WORKER_SOCKET, ...args])
  const instance = JSON.parse((await docker('inspect', 'dsh-job-' + row.lease)).stdout)[0]
  assert.equal(instance.Config.Labels['ai.deepseek.dsh.workplace.lease'], row.lease)
  await docker('kill', instance.Id)
  await until(async () => (await json(sam, path(failed))).state === 'review', 'Failed worker did not enter review')
  assert.equal((await statement()).remaining, 2)
  pass('Loss of the test container releases the reservation; its retired request ID cannot dispatch again')
  const observation = await until(async () => {
    try { return JSON.parse(await readFile(join(site.root, 'observed.json'), 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }, 'No model usage receipt', 80_000)
  assert.equal(observation.answered, true, JSON.stringify(observation))
  assert.equal(observation.calls, 1)
  const modelPath = '/mobile/usage/model?session=' + session
  assert.equal((await call(ada, modelPath)).status, 404)
  assert.equal((await call(lee, modelPath)).status, 404)
  const { turns } = await json(sam, modelPath)
  assert.equal(turns.length, 1)
  const usage = turns[0].usage
  assert.ok(usage && usage.totalTokens > 0)
  assert.equal(usage.uncachedInputTokens, observation.usage.inputTokens)
  assert.equal(usage.outputTokens, observation.usage.outputTokens)
  for (const field of ['cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens'])
    if (observation.usage[field] !== undefined) assert.equal(usage[field], observation.usage[field])
  assert.deepEqual(usage.routes, [{ provider: live ? 'minimax-cn' : 'meter-fixture', model: live ? 'MiniMax-M3' : 'text' }])
  if (capture) await writeFile(join(capture, 'model.json'), JSON.stringify({ live, calls: observation.calls,
    stream: observation.usage, journal: usage }, null, 2) + '\n')
  await page.locator('#refresh').click()
  await page.locator('#usage-session').selectOption(session)
  await page.locator('#model-entries').getByText(new RegExp(usage.totalTokens + ' 词元')).waitFor()
  await page.locator('#unit-entries').getByText(/已释放 2/u).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('statement')
  pass((live ? 'Real MiniMax' : 'Controlled adapter') + ' stream matches account journal and rendered exact token total; foreign session lookup denied')
  await site.restart()
  assert.equal((await call(sam, '/mobile/usage')).status, 401)
  sam = await login('sam')
  await json(sam, path(id), 'PUT', input)
  await json(sam, path(failed), 'PUT', { text: 'Disposable node loss', delaySeconds: 25 })
  const restored = await statement()
  assert.equal(restored.payments.length, 2)
  assert.equal((await notice(event)).status,200)
  assert.equal(restored.items.length, 2)
  assert.deepEqual(restored.items.find(x => x.id === id), credited.items[0])
  assert.equal(restored.items.find(x => x.id === failed).state, 'released')
  assert.equal(restored.remaining, 2)
  assert.deepEqual((await json(sam, modelPath)).turns, turns)
  pass('Restart preserves the refund, released failed job, usable allowance and account-scoped cold Session usage')
  const copy = await site.restorePaused()
  sam = await login('sam')
  assert.deepEqual(await statement(), restored)
  assert.equal((await call(sam, path(randomUUID()), 'PUT', input)).status, 429)
  assert.equal((await json(sam, path(id), 'PUT', input)).state, 'succeeded')
  const prefix = JSON.parse(query(copy, 'SELECT value FROM unit_globals WHERE unit=?', 'workplace_objects')[0].value).location.prefix
  const stored = await readFile(join(copy, 'objects', bucket, prefix, 'north', published.id))
  assert.equal(digest(stored), final.reportSha256)
  assert.deepEqual((await json(sam, modelPath)).turns, turns)
  pass('Stopped recovery copy preserves statements, model usage and private object digest while refusing new reservations')
} finally {
  delete process.env.MINIMAX_CN_API_KEY
  try { await browser?.close() } finally { await site?.close() }
}
