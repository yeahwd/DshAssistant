/** Synthetic Feishu peer, shipped worker profile and independent SQLite and Docker result checks. */
import assert from 'node:assert/strict'
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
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

const root = await mkdtemp(join(tmpdir(), 'channel-fixture-'))
const config = {
  appId: 'cli_synthetic',
  tenant: 'tenant_synthetic',
  appSecret: randomUUID(),
  encryptKey: randomUUID(),
  verificationToken: randomUUID(),
  freshnessSeconds: 300,
  routes: [
    {
      openId: 'ou_private',
      chatId: 'oc_private',
      org: 'north',
      user: 'sam',
      attachments: true,
      expert: 'document-statistics', additionalExperts: ['open-task-lines'],
    },
  ],
}
const capture = process.env.DSH_TEST_CHANNEL_EVIDENCE
const bodyText = 'Private statistics\nsecond line\n'
const fileText = 'Attachment report\n',
  downloaded = [],
  replies = []
const botToken = randomBytes(24).toString('hex')
const download = Promise.withResolvers()
const originalReply = Promise.withResolvers()
const peer = createServer(async (req, res) => {
  const parts = []
  for await (const chunk of req) parts.push(chunk)
  const raw = Buffer.concat(parts).toString()
  const json = (data) => res.end(JSON.stringify(data))
  if (req.url === '/open-apis/auth/v3/tenant_access_token/internal') {
    const credentials = JSON.parse(raw)
    if (credentials.app_id !== config.appId || credentials.app_secret !== config.appSecret) {
      res.writeHead(401).end()
      return
    }
    json({ code: 0, tenant_access_token: botToken })
    return
  }
  if (req.headers.authorization !== 'Bearer ' + botToken) {
    res.writeHead(403).end()
    return
  }
  if (req.url.match(/^\/open-apis\/im\/v1\/messages\/om_(file|pending)\/resources\/file_test\?type=file$/u)) {
    downloaded.push(req.url)
    if (req.url.includes('om_pending')) {
      await download.promise
    }
    res.end(fileText)
    return
  }
  if (req.url.endsWith('/reply') && req.method === 'POST') {
    const { content, msg_type, uuid } = JSON.parse(raw)
    replies.push({ path: req.url, text: JSON.parse(content).text, kind: msg_type, uuid })
    if (req.url.includes('om_original')) await originalReply.promise
    if (req.url.includes('om_uncertain')) {
      res.destroy()
      return
    }
    json({ code: 0, data: { message_id: 'om_reply_' + replies.length } })
    return
  }
  res.writeHead(404).end()
})
let app, browser, s3
function encrypted(value) {
  const iv = randomBytes(16),
    cipher = createCipheriv('aes-256-cbc', createHash('sha256').update(config.encryptKey).digest(), iv)
  return JSON.stringify({
    encrypt: Buffer.concat([iv, cipher.update(JSON.stringify(value)), cipher.final()]).toString('base64'),
  })
}
function event(message, overrides = {}) {
  return {
    schema: '2.0',
    header: {
      event_id: randomUUID(),
      event_type: 'im.message.receive_v1',
      app_id: config.appId,
      tenant_key: config.tenant,
      token: config.verificationToken,
    },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_private' }, tenant_key: config.tenant },
      message: {
        chat_type: 'p2p',
        chat_id: 'oc_private',
        create_time: String(Date.now()),
        message_id: message,
        message_type: 'text',
        content: JSON.stringify({ text: bodyText }),
        ...overrides,
      },
    },
  }
}
async function send(value, options = {}) {
  const raw = encrypted(value),
    nonce = randomUUID(),
    stamp = String(Math.floor(Date.now() / 1000) - (options.age ?? 0))
  return fetch(app.jobs + '/assistant/events/feishu', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-lark-request-nonce': nonce,
      'x-lark-request-timestamp': stamp,
      'x-lark-signature': options.invalid ? '0'.repeat(64) : digest(stamp + nonce + config.encryptKey + raw),
    },
    body: raw,
  })
}
const records = () => query(root, 'select value from u_workplace_channels_messages').map((r) => JSON.parse(r.value))
const jobs = () => query(root, 'select value from u_workplace_jobs_jobs').map((r) => JSON.parse(r.value))
async function until(check, why) {
  const end = Date.now() + 25000
  do {
    if (await check()) return
    await delay(80)
  } while (Date.now() < end)
  throw new Error(why)
}
async function shot(p, name) {
  if (capture) {
    await mkdir(capture, { recursive: true })
    await p.screenshot({ path: join(capture, name + '.png'), fullPage: true })
  }
}
const launch = () => boot(root, s3.endpoint, undefined, 'workplace-worker')
async function api(path, token, data) {
  return fetch(app.jobs + '/assistant/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  })
}
try {
  peer.listen(0, '127.0.0.1')
  await once(peer, 'listening')
  config.apiOrigin = 'http://127.0.0.1:' + peer.address().port
  process.env.DSH_WORKPLACE_CHANNEL_FILE = join(root, 'channel.json')
  await writeFile(process.env.DSH_WORKPLACE_CHANNEL_FILE, JSON.stringify(config), { mode: 0o600 })
  await prepare(
    root,
    process.env.DSH_TEST_WORKER_BUNDLE ??
      fileURLToPath(new URL('../../../../packages/bundle/workplace-worker', import.meta.url)),
  )
  await writeFile(
    join(root, 'worker.json'),
    JSON.stringify({
      provider: 'docker',
      socketPath: process.env.DSH_TEST_WORKER_SOCKET,
      image: process.env.DSH_TEST_WORKER_IMAGE,
      port: 0,
      pollMs: 180,
      leaseMs: 30000,
      timeoutMs: 7000,
      maxPending: 12,
      maxBodyBytes: 8192,
      maxDelaySeconds: 5,
      memoryBytes: 33554432,
      nanoCpus: 250000000,
      pidsLimit: 24,
      workspaceBytes: 1048576,
    }),
    { mode: 0o600 },
  )
  s3 = await objectServer(root)
  app = await launch()
  assert.ok(app.jobs)
  if (process.env.DSH_TEST_WORKER_ENTRY) {
    await app.checkWorkerEntry()
    console.log('PASS Loader executed the specified worker entry')
  }
  const challenge = { type: 'url_verification', token: config.verificationToken, challenge: randomUUID() }
  assert.deepEqual(await (await send(challenge)).json(), { challenge: challenge.challenge })
  const unsigned = value => fetch(app.jobs + '/assistant/events/feishu', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: encrypted(value),
  })
  assert.deepEqual(await (await unsigned(challenge)).json(), { challenge: challenge.challenge })
  assert.equal((await unsigned(event('om_unsigned'))).status, 403)
  assert.equal((await unsigned({ ...challenge, token: 'wrong' })).status, 403)
  assert.equal((await send(event('om_ignored'))).status, 200)
  assert.equal(records().length, 0)
  browser = await chromium.launch()
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 900, height: 700 } })
  await page.goto(app.jobs + '/assistant')
  await page.getByLabel('组织账号').fill('sam')
  await page.getByLabel('账号访问密钥').fill(keys.sam)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByText('尚无消息任务').waitFor()
  const empty = (await page.locator('main').ariaSnapshot()) + '\n'
  const expected = new URL('../expected/assistant-unbound.expected.md', import.meta.url)
  if (process.env.DSH_SNAPSHOT === 'refresh') await writeFile(expected, empty)
  else assert.equal(empty, await readFile(expected, 'utf8'))
  await shot(page, 'empty')
  await page.getByRole('button', { name: '绑定私聊', exact: true }).click()
  await page.getByText('已绑定', { exact: true }).waitFor()
  for (const opts of [{ invalid: true }, { age: 1200 }])
    assert.equal((await send(event('om_invalid'), opts)).status, 403)
  const foreign = event('om_foreign')
  foreign.header.tenant_key = 'other'
  assert.equal((await send(foreign)).status, 403)
  const stranger = event('om_unbound')
  stranger.event.sender.sender_id.open_id = 'ou_other'
  for (const msg of [stranger, event('om_group', { chat_type: 'group' }), event('om_other', { chat_id: 'oc_other' })])
    assert.equal((await send(msg)).status, 200)
  assert.equal(records().length, 0)
  console.log('PASS encrypted challenge, signature, freshness, tenant, direct conversation, sender and consent')
  const msg = event('om_original')
  const duplicate = structuredClone(msg)
  duplicate.header.event_id = randomUUID()
  assert.deepEqual(await Promise.all([msg, duplicate, msg].map(async (x) => (await send(x)).status)), [200, 200, 200])
  await until(() => replies.length === 1, 'waiting for the first reply')
  await page.getByRole('button', { name: '刷新' }).click()
  await page.getByText(/正在回复/).waitFor()
  await shot(page, 'running')
  originalReply.resolve()
  await until(() => records()[0]?.state === 'delivered', 'expected verified reply')
  assert.equal(replies.length, 1)
  assert.equal(jobs().length, 1)
  assert.equal(replies[0].path, '/open-apis/im/v1/messages/om_original/reply')
  assert.equal(replies[0].uuid, records()[0].id)
  const hash = digest(bodyText)
  assert.equal(jobs()[0].report, '31 2 4 ' + hash + '\n')
  const expectedReply = new URL('../expected/assistant-reply.expected.txt', import.meta.url)
  assert.equal(replies[0].text + '\n', await readFile(expectedReply, 'utf8'))
  assert.equal(jobs()[0].owner, 'sam')
  const other = await (await api('login', null, { user: 'lee', key: keys.lee })).json()
  assert.deepEqual((await (await api('status', other.token)).json()).items, [])
  assert.equal((await api('bind', other.token, {})).status, 403)
  assert.equal(
    (
      await fetch(app.jobs + '/jobs/' + records()[0].id + '/result', {
        headers: { authorization: 'Bearer ' + other.token },
      })
    ).status,
    404,
  )
  console.log(
    'PASS repeated webhook created one owner-scoped Docker job and one original-message reply with independently verified SHA-256',
  )
  const invalidFile = event('om_unsupported', {
    message_type: 'file', content: JSON.stringify({ file_key: 'unavailable', file_name: 'archive.zip' }),
  })
  assert.equal((await send(invalidFile)).status, 415)
  const file = { message_type: 'file', content: JSON.stringify({ file_key: 'file_test', file_name: 'report.txt' }) }
  assert.equal((await send(event('om_file', file))).status, 200)
  await until(() => records().some((r) => r.message === 'om_file' && r.state === 'delivered'), 'attachment delivery')
  assert.match(replies.at(-1).text, new RegExp(digest(fileText)))
  assert.equal(downloaded.length, 1)
  await page.getByRole('button', { name: '刷新' }).click()
  await page
    .getByText(/已回复/)
    .first()
    .waitFor()
  await shot(page, 'completed')
  assert.equal((await send(event('om_pending', file))).status, 200)
  await until(() => downloaded.some(url => url.includes('om_pending')), 'waiting for the second attachment')
  await page.getByRole('button', { name: '刷新' }).click()
  await page.getByText(/已接收/).waitFor()
  await shot(page, 'pending')
  await page.getByRole('button', { name: '解除绑定' }).click()
  await page.getByText('等待绑定', { exact: true }).waitFor()
  download.resolve()
  await until(() => records().some((r) => r.state === 'denied'), 'revoked pending file')
  assert.equal(jobs().length, 2)
  await page.getByRole('button', { name: '绑定私聊', exact: true }).click()
  await page.getByText('已绑定', { exact: true }).waitFor()
  await send(event('om_uncertain'))
  await until(
    () => records().some((r) => r.message === 'om_uncertain' && r.state === 'review'),
    'lost reply acknowledgement',
  )
  await page.setViewportSize({ width: 390, height: 750 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByRole('button', { name: '刷新' }).click()
  await page.getByText(/需要核对结果/).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot(page, 'review')
  console.log(
    'PASS authorized file download, unbind during download, failed acknowledgement requires review and narrow UI',
  )
  await browser.close()
  browser = undefined
  await app.close()
  app = undefined
  app = await launch()
  assert.equal((await send(msg)).status, 200)
  const again = await (await api('login', null, { user: 'sam', key: keys.sam })).json()
  const status = await (await api('status', again.token)).json()
  assert.equal(status.bound, true)
  assert.deepEqual(status.items.map((i) => i.state).sort(), ['delivered', 'delivered', 'denied', 'review'])
  assert.equal(jobs().length, 3)
  assert.equal(replies.length, 3)
  assert.deepEqual(status.experts, ['document-statistics','open-task-lines'])
  assert.equal((await api('bind', again.token, {expert:'unknown'})).status,400)
  browser = await chromium.launch()
  const expertPage = await browser.newPage({locale:'zh-CN'})
  await expertPage.goto(app.jobs+'/assistant')
  await expertPage.getByLabel('组织账号').fill('sam')
  await expertPage.getByLabel('账号访问密钥').fill(keys.sam)
  await expertPage.getByRole('button',{name:'登录',exact:true}).click()
  await expertPage.getByRole('button',{name:'解除绑定',exact:true}).click()
  await expertPage.getByLabel('文档处理专家').selectOption('open-task-lines')
  await expertPage.getByRole('button',{name:'绑定私聊',exact:true}).click()
  await expertPage.getByRole('button',{name:'解除绑定',exact:true}).waitFor()
  assert.equal((await (await api('status',again.token)).json()).expert,'open-task-lines')
  await send(event('om_headings', {message_type:'text',content: JSON.stringify({text:'- [ ] First\r\n- [x] done\nbody\n* [ ] Second\n'})}))
  await until(()=>records().some(r=>r.message==='om_headings' && r.state==='delivered'),'open task expert delivery')
  const result = replies.at(-1)
  assert.equal(result.text, '未勾选任务行 / Open task lines\n2\nSHA-256  ' + digest('- [ ] First\n* [ ] Second\n'))
  console.log('PASS operator-admitted checklist expert processed only open task lines and delivered its independent digest')
  if (capture) {
    const evidence = {
      service: 'isolated local Feishu protocol fixture',
      records: records().map(({ id, message, state, replyId }) => ({ id, message, state, replyId })),
      jobs: jobs().map(({ id, owner, report, state }) => ({ id, owner, report, state })),
      replies: replies.map(({ path, uuid }) => ({ path, uuid })),
      attachments: downloaded,
    }
    await writeFile(join(capture, 'receipts.json'), JSON.stringify(evidence, null, 2) + '\n')
  }
  const origin = app.jobs
  await app.unload('workplace-jobs')
  await assert.rejects(fetch(origin + '/assistant/status'))
  console.log(
    'PASS restart and unload; receipts, bindings, outcomes and worker counts verified from independent stores',
  )
  await app.close()
  app = undefined
  delete process.env.DSH_WORKPLACE_CHANNEL_FILE
  app = await launch()
  assert.equal((await fetch(app.jobs + '/assistant')).status, 404)
  assert.equal((await fetch(app.jobs + '/jobs/' + records()[0].id)).status, 401)
  console.log('PASS disabling the channel preserves authenticated worker admission')
} finally {
  download.resolve()
  originalReply.resolve()
  try {
    await browser?.close()
  } finally {
    try {
      await app?.close()
    } finally {
      try {
        await s3?.close()
      } finally {
        peer.closeAllConnections()
        await new Promise((resolve) => peer.close(resolve))
        await rm(root, { recursive: true, force: true })
      }
    }
  }
}
