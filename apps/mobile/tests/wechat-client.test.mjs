/** Mini Program lifecycle and visible operations driven through the page's platform callbacks. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const read = name => readFile(new URL('../wechat/pages/workspace/' + name, import.meta.url), 'utf8')
const copy = { exports: {} }
runInNewContext(await read('copy.js'), { module: copy })
const source = await read('index.js')
const task = { id: 'test-task', state: 'running', title: 'Weekly review', filename: 'notes.md' }
function fixture(origin = 'https://workplace.example') {
  let page, connected, allow = false, answer = 200
  const log = []
  const replies = {
    '/mobile/wechat/login': { token: 'test-session' }, '/mobile/logout': {}, '/mobile/session': { org: 'north', user: 'sam' },
    '/mobile/jobs': { items: [task] }, '/mobile/library': { items: [{ owner: 'sam', id: 'test-file', name: 'Notes' }] },
    '/mobile/library?owner=sam&id=test-file': { name: 'Notes', versions: [{ text: 'Current version' }] },
    '/mobile/jobs/test-task/cancel': {}, '/jobs/test-task/result': 'Test report',
  }
  const wx = {
    getAppBaseInfo: () => ({ language: 'en' }),
    onNetworkStatusChange: fn => { connected = fn }, offNetworkStatusChange: () => { connected = null },
    login: options => options.success({ code: 'one-use-code' }),
    showModal: options => { log.push({ modal: options.content }); options.success({ confirm: allow }) },
    request(options) {
      const path = options.url.slice(origin.length)
      assert.ok(Object.hasOwn(replies, path), path)
      log.push({ path, data: options.data, header: options.header })
      options.success({ statusCode: answer, data: replies[path] })
    },
  }
  runInNewContext(source, { wx, Page: p => { page = p }, require: key => key === './copy' ? copy.exports : { origin } })
  page.setData = patch => Object.assign(page.data, patch)
  page.onLoad()
  page.onShow()
  return { page, log, network: v => connected({ isConnected: v }), choose: v => { allow = v }, failWith: v => { answer = v } }
}
const login = p => p.login({ detail: { value: { user: 'sam', key: 'test-key' } } })
const target = kind => ({ currentTarget: { dataset: { kind, index: 0 } } })

test('requires a configured HTTPS domain and submits a WeChat code alongside the workplace account', async () => {
  const missing = fixture('http://example.test')
  await login(missing.page)
  assert.equal(missing.log.length, 0)
  const { page, log } = fixture()
  await login(page)
  assert.equal(log[0].data.code, 'one-use-code')
  assert.equal(log[0].path, '/mobile/wechat/login')
  assert.equal(log[0].header.authorization, undefined)
  assert.equal(log[1].header.authorization, 'Bearer test-session')
  assert.equal(page.data.account, 'north / sam')
  assert.equal(page.data.jobs[0].stoppable, true)
  await page.open(target('file'))
  assert.equal(page.data.selected.text, 'Current version')
  page.onHide()
  assert.equal(page.data.selected, null)
  assert.equal(page.data.jobs.length, 0)
})

test('names the account and target before cancellation and drops private data on reconnection denial', async () => {
  const { page, log, choose, failWith, network } = fixture()
  await login(page)
  await page.cancel(target('job'))
  assert.ok(log.some(x => x.modal === 'north / sam\nWeekly review\nnotes.md'))
  assert.equal(log.filter(x => x.path?.endsWith('/cancel')).length, 0)
  choose(true)
  await page.cancel(target('job'))
  assert.equal(log.filter(x => x.path?.endsWith('/cancel')).length, 1)
  network(false)
  assert.equal(page.data.files.length, 0)
  failWith(401)
  network(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.session, null)
  assert.equal(page.data.account, '')
  assert.equal(page.data.signedIn, false)
  assert.equal(page.data.status, copy.exports.en.expired)
  page.onUnload()
})
