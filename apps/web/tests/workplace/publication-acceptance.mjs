/** Run real workplace profiles, S3-backed releases, independent visitor requests and browser controls. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { tlsVisitor } from './publication-tls.mjs'
import {
  boot,
  digest,
  keys,
  objectServer,
  prepare,
  query,
} from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root = await mkdtemp(join(tmpdir(), 'site-fixture-'))
const evidence = process.env.DSH_TEST_PUBLICATION_EVIDENCE
const settings = { port: 0, target: 'loopback', maxVersions: 8, maxPreviews: 16 }
const html = (label) =>
  '<!doctype html><html lang="en"><meta charset="utf-8"><title>Release</title>' +
  '<h1>' +
  label +
  '</h1><button onclick="this.textContent=2">1</button></html>'
let service, store, browser
async function start(config = settings) {
  service = await boot(root, store.endpoint, undefined, 'workplace-server', config)
  if (process.env.DSH_TEST_PUBLICATION_ENTRY) await service.checkObjectEntry()
}
async function stop() {
  const old = service
  service = undefined
  await old?.close()
}
async function api(path, token, data) {
  return fetch(service.origin + '/publication/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  })
}
const login = async (user) => (await (await api('login', null, { user, key: keys[user] })).json()).token
const snapshot = new URL('../expected/publication-empty.expected.md', import.meta.url)
try {
  if (evidence) await mkdir(evidence, { recursive: true })
  await prepare(root)
  store = await objectServer(root)
  await start()
  browser = await chromium.launch()
  const manager = await browser.newPage({ locale: 'zh-CN', viewport: { width: 980, height: 800 } })
  const visitor = await browser.newPage({ locale: 'zh-CN' })
  const shot = async (name) => {
    if (evidence) await manager.screenshot({ path: join(evidence, name + '.png'), fullPage: true })
  }
  const button = (name) => manager.getByRole('button', { name, exact: true })
  const adminLogin = async () => {
    await manager.goto(service.origin + '/publication')
    await manager.getByLabel('组织账号').fill('sam')
    await manager.getByLabel('账号访问密钥').fill(keys.sam)
    await button('登录').click()
    await button('刷新').waitFor()
  }
  await adminLogin()
  await manager.getByText('还没有网站。', { exact: false }).waitFor()
  const empty = (await manager.locator('main').ariaSnapshot()) + '\n'
  if (process.env.DSH_SNAPSHOT === 'refresh') await writeFile(snapshot, empty)
  else assert.equal(empty, await readFile(snapshot, 'utf8'))
  await shot('empty')
  const stage = async (label) => {
    await manager.getByLabel('网站名称').fill('Release notes')
    await manager
      .getByLabel('单文件 HTML')
      .setInputFiles({ name: 'index.html', mimeType: 'text/html', buffer: Buffer.from(html(label)) })
    if (label === 'First release') {
      await manager.route(
        '**/publication/change',
        async (route) => {
          assert.equal((await route.fetch()).status(), 200)
          await route.abort('failed')
        },
        { times: 1 },
      )
      await button('保存草稿').click()
      await manager.getByText('操作未完成，请刷新并核对版本。', { exact: true }).waitFor()
      await shot('rejected')
    }
    await button('保存草稿').click()
    await manager.getByText('草稿已保存', { exact: true }).waitFor()
  }
  const confirmed = async (label) => {
    await button(label).click()
    await button('确认更改').click()
    await manager.getByText('更改已保存', { exact: true }).waitFor()
  }
  await stage('First release')
  const sam = await login('sam'),
    lee = await login('lee')
  const index = async (token) => (await (await api('index', token)).json()).sites
  const initial = await index(sam)
  assert.equal(initial.length, 1)
  const [draft] = initial
  assert.equal(draft.versions.length, 1)
  assert.equal(draft.url, null)
  const site = draft.id,
    first = draft.versions[0].object
  assert.deepEqual(await index(lee), [])
  assert.equal((await api('preview', lee, { site, object: first })).status, 404)
  assert.equal((await api('change', lee, { site, revision: 1, object: first, action: 'publish' })).status, 404)
  const resume = Promise.withResolvers()
  await manager.route(
    '**/publication/preview',
    async (route) => {
      await resume.promise
      await route.continue()
    },
    { times: 1 },
  )
  try {
    await button('准备预览').click()
    await manager.getByText('处理中…', { exact: true }).waitFor()
    await shot('working')
  } finally {
    resume.resolve()
  }

  const previewLink = manager.getByRole('link', { name: '打开限时预览' })
  await previewLink.waitFor()
  const preview = await previewLink.getAttribute('href'),
    origin = new URL(preview).origin
  settings.port = Number(new URL(origin).port)
  assert.notEqual(new URL(origin).hostname, new URL(service.origin).hostname)
  const publicUrl = origin + '/sites/' + site
  const read = async (url) => {
    const r = await fetch(url)
    return { status: r.status, body: await r.text() }
  }
  assert.deepEqual(await read(publicUrl), { status: 404, body: '' })
  assert.equal((await read(preview)).body, html('First release'))
  const res = await visitor.goto(preview)
  await visitor.getByRole('button', { name: '1' }).click()
  await visitor.getByRole('button', { name: '2' }).waitFor()
  const headers = res.headers()
  assert.match(headers['content-security-policy'], /sandbox allow-scripts;/u)
  assert.ok(!headers['content-security-policy'].includes('allow-same-origin'))
  assert.equal(headers['set-cookie'], undefined)
  assert.equal(headers['access-control-allow-origin'], undefined)
  assert.equal(await visitor.evaluate(() => self.origin), 'null')
  assert.equal(
    await visitor.evaluate(() => {
      try {
        localStorage.length
        return true
      } catch (e) {
        return e.name
      }
    }),
    'SecurityError',
  )
  assert.equal((await fetch(origin + '/publication/index')).status, 404)
  assert.equal((await fetch(origin + '/objects/' + first)).status, 404)
  assert.equal((await api('index', null)).status, 401)
  await button('发布所选版本').click()
  await shot('confirm')
  await button('取消').click()
  assert.equal((await read(publicUrl)).status, 404)
  await confirmed('发布所选版本')
  assert.equal(await manager.getByRole('link', { name: '访问已发布版本' }).getAttribute('href'), publicUrl)
  const one = await read(publicUrl)
  assert.equal(one.body, html('First release'))
  await stage('Second release')
  assert.equal((await read(publicUrl)).body, one.body)
  await confirmed('更新到所选版本')
  const two = await read(publicUrl)
  assert.equal(two.body, html('Second release'))
  await shot('published')
  const [updated] = await index(sam)
  assert.equal((await api('change', sam, { site, revision: draft.revision, action: 'withdraw' })).status, 409)
  await stop()
  await start()
  assert.equal((await read(publicUrl)).body, two.body)
  assert.equal((await read(preview)).status, 404)
  await adminLogin()
  await manager.getByLabel('选择版本').selectOption(first)
  await confirmed('回滚到所选版本')
  assert.equal((await read(publicUrl)).body, one.body)
  const [restored] = await index(await login('sam'))
  assert.equal(restored.active, first)
  await confirmed('下线网站')
  assert.equal((await read(publicUrl)).status, 404)
  assert.equal(await manager.getByRole('link', { name: '访问已发布版本' }).count(), 0)
  const journal = query(root, 'select value from u_workplace_publications_sites').map((r) => JSON.parse(r.value))
  assert.equal(journal.length, 1)
  assert.deepEqual(
    journal[0].versions.map((v) => v.sha256),
    [digest(one.body), digest(two.body)],
  )
  assert.equal(journal[0].live, null)
  console.log(
    'PASS preview, cancellation, publish, update, stable link across restart, rollback and withdrawal; external bytes match SQLite versions',
  )
  console.log(
    'PASS opaque visitor origin, interactive HTML, no site credentials, owner-only controls and private objects',
  )
  await manager.locator('summary').click()
  await manager.getByLabel('小程序标题').fill('工时指南')
  await manager.getByLabel('页面正文').fill('记录本周工时。')
  const download = manager.waitForEvent('download')
  await button('下载小程序工程').click()
  const archive = await download
  const project = join(evidence ?? root, 'mini-program.zip')
  await archive.saveAs(project)
  const originalZip = await readFile(project)
  assert.ok(originalZip.byteLength > 300)
  await button('保存项目版本').click()
  await manager.locator('#miniVersions option').first().waitFor({state:'attached'})
  const token = await login('sam')
  const v1 = {base:0,content:{title:'工时指南',body:'记录本周工时。'}}
  assert.equal((await api('mini-version',token,v1)).status,200)
  assert.equal((await api('mini-version',token,{...v1,content:{...v1.content,body:'different'}})).status,409)
  await manager.getByLabel('页面正文').fill('第二版')
  await button('保存项目版本').click()
  await manager.locator('#miniVersions option').nth(1).waitFor({state:'attached'})
  const versions=(await(await api('index',token)).json()).miniVersions
  assert.deepEqual(versions.map(row=>row.version),[1,2])
  assert.equal(versions[0].sha256,digest(originalZip))
  assert.equal((await api('mini-export',await login('lee'),{version:1})).status,404)
  const exported=await api('mini-export',token,{version:1})
  assert.deepEqual(Buffer.from(await exported.arrayBuffer()),originalZip)
  console.log('PASS versioned private mini program exports, duplicate save, stale edit, older ZIP digest and foreign account denial')
  await manager.setViewportSize({ width: 390, height: 800 })
  await manager.emulateMedia({ colorScheme: 'dark' })
  assert.ok(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('offline-mini')
  const checks = {
    scope: 'self-hosted loopback HTTP, local S3 and SQLite',
    versions: updated.versions,
    served: [
      { action: 'publish', status: one.status, sha256: digest(one.body) },
      { action: 'update', status: two.status, sha256: digest(two.body) },
      { action: 'restart', sha256: digest(two.body) },
      { action: 'rollback', sha256: digest(one.body) },
      { action: 'withdraw', status: 404 },
    ],
    privateHost: new URL(service.origin).hostname,
    visitorHost: new URL(publicUrl).hostname,
    sandboxOrigin: 'null',
    projectSha256: digest(await readFile(project)),
  }
  if (evidence) await writeFile(join(evidence, 'receipts.json'), JSON.stringify(checks, null, 2) + '\n')
  await stop()
  await start({ ...settings, target: 'preview-only' })
  await adminLogin()
  await manager.getByText('仅可预览。', { exact: false }).waitFor()
  assert.equal(await button('发布所选版本').isDisabled(), true)
  assert.equal(
    (await api('change', await login('sam'), { site, revision: journal[0].revision, object: first, action: 'publish' }))
      .status,
    503,
  )
  assert.equal((await read(publicUrl)).status, 404)
  await shot('unavailable')
  await service.unload()
  await assert.rejects(fetch(publicUrl))
  if (process.env.DSH_TEST_PUBLICATION_TLS === '1') {
    await stop()
    const edge = await tlsVisitor(root, settings.port)
    const savedTrust = process.env.NODE_EXTRA_CA_CERTS
    process.env.NODE_EXTRA_CA_CERTS = edge.ca
    try {
      await start({ ...settings, target: edge.origin })
      const token = await login('sam')
      const change = async (action, object) => {
        const [row] = await index(token)
        return api('change', token, { site, revision: row.revision, action, ...(object ? { object } : {}) })
      }
      edge.setRouted(false)
      assert.equal((await change('publish', first)).status, 503)
      assert.equal((await api('preview', token, { site, object: first })).status, 503)
      assert.equal((await index(token))[0].url, null)
      edge.setRouted(true)
      const observations = []
      for (const [object, body] of [
        [first, one.body],
        [updated.active, two.body],
        [first, one.body],
      ]) {
        assert.equal((await change('publish', object)).status, 200)
        assert.equal((await index(token))[0].url, edge.origin + '/sites/' + site)
        const retrieved = await edge.read('/sites/' + site)
        assert.equal(retrieved.tls, true)
        assert.equal(retrieved.status, 200)
        assert.equal(retrieved.body, body)
        observations.push(digest(retrieved.body))
      }
      assert.equal((await change('withdraw')).status, 200)
      assert.equal((await edge.read('/sites/' + site)).status, 404)
      checks.https = {
        trust: 'one-run local certification authority',
        unrouted: 503,
        publishedDigests: observations,
        withdrawn: 404,
      }
      if (evidence) await writeFile(join(evidence, 'receipts.json'), JSON.stringify(checks, null, 2) + '\n')
      console.log(
        'PASS verified HTTPS ingress; broken route produces no release; public bytes, rollback and withdrawal checked through TLS',
      )
    } finally {
      if (savedTrust === undefined) delete process.env.NODE_EXTRA_CA_CERTS
      else process.env.NODE_EXTRA_CA_CERTS = savedTrust
      await edge.close()
    }
  }
  console.log('PASS preview-only and unload; no fabricated publication or mini program URL')
} finally {
  try {
    await browser?.close()
  } finally {
    try {
      await stop()
    } finally {
      try {
        await store?.close()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  }
}
