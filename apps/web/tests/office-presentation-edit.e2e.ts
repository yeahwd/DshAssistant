/** Real office Loader, browser and filesystem with a controlled presentation SDK. */
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished, vi } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'
import type {} from '@deepseek-ai/dsh-document-edit'

const fixture = fileURLToPath(new URL('../../../scripts/fixtures/office-edit/plan.pptx', import.meta.url))
const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const editorOrigin = 'https://slides.s19.invalid'
const proposal = JSON.stringify([{ id: 'title-1', text: 'Launch approved', accent: 'accent3' }, { id: 'image-1', x: 4100000, flipH: true }])
function signed(payload: object, secret: string): string {
  const body = [JSON.stringify({ alg: 'HS256' }), JSON.stringify(payload)].map(s => Buffer.from(s).toString('base64url')).join('.')
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url')
}

it.each([false, true])('reviews selected slide objects and isolates the review grant with private editor configured=%s', async (configured) => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-slide-edit-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const secret = randomBytes(32).toString('hex')
  vi.stubEnv('DSH_S19_TEST_JWT', secret)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const patch = join(temp, 'editor.yml')
  await writeFile(patch, configured ? [
    '- id: document-editor-office', '  disabled: false', '  config:', '    editorOrigin: ' + editorOrigin,
    '    deliveryOrigin: https://delivery.s19.invalid', '    secretEnv: DSH_S19_TEST_JWT',
    '    leaseMs: 120000', '    maxFileBytes: 1048576', '    maxOpenFiles: 8', '    requestTimeoutMs: 10000',
  ].join('\n') : '- id: document-editor-office\n  disabled: true\n')
  const responses = join(temp, 'model.json')
  await writeFile(responses, JSON.stringify((configured ? ['READY', ...Array<string>(3).fill(proposal)] : ['READY']).map(text => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' }, { type: 'block-end', index: 0, block: { type: 'text', text } }, { type: 'finish', reason: { kind: 'stop' } },
  ] }))))
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(office, 'cordis.patch.yml'), patch, fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')],
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url)), compareReplaySession: false, replayOverride: responses,
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(14000)
  await page.route(editorOrigin + '/**', route => route.abort())
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const dir = join(scaffold.workspaceCwd, 'workspace')
  const path = join(dir, 'plan.pptx')
  const original = await readFile(fixture)
  await writeFile(path, original)
  const settled = scaffold.whenTurnSettled()
  await writeComposerDraft(page, page.locator('[data-composer-input]').first(), 'Reply READY')
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  const agent = scaffold.ctx.agents.get(await settled)!
  const api = scaffold.ctx.documentEdit
  const signal = new AbortController().signal
  await page.locator('[data-sidebar-right-expand]').click()
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()
  await page.locator('[data-files-entry="file"]').getByRole('button', { name: 'plan.pptx', exact: true }).click()
  const menu = page.locator('[data-document-viewer-menu]:visible')
  await menu.click()
  await page.getByRole('menuitem', { name: 'Presentation editor', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Presentation editor' })
  await expect.poll(() => panel.getByRole('status').innerText()).toContain(configured ? 'could not confirm' : 'private presentation editor is unavailable')
  expect(await panel.ariaSnapshot()).toMatchSnapshot()
  if (process.env.DSH_S19_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S19_CAPTURE_DIR, configured ? 'engine-offline.png' : 'no-deployment.png') })
  expect(await readFile(path)).toEqual(original)
  if (!configured) {
    await expect(api.openPresentation(agent, path, false, signal)).rejects.toMatchObject({ code: 'document-edit/unavailable' })
    return
  }
  await page.unroute(editorOrigin + '/**')
  await page.route(editorOrigin + '/web-apps/apps/api/documents/api.js', route => route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(new URL('./fixtures/office/presentation-sdk.js', import.meta.url)) }))
  await panel.getByRole('button', { name: 'Retry connection' }).click()
  const instruction = panel.getByLabel('Slide edit instruction')
  const frame = panel.frameLocator('iframe[title="Presentation editor"]')
  const primary = frame.locator('output')
  await primary.waitFor()
  const screenshot = async (name: string) => {
    if (process.env.DSH_S19_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S19_CAPTURE_DIR, name + '.png') })
  }
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const status = panel.getByRole('status').last()
  const suggest = button('Suggest slide changes'), accept = button('Accept change')
  const preview = panel.frameLocator('iframe[title="Proposed slide"]')
  const checkbox = panel.getByRole('checkbox')
  const local = (url: string) => new URL(new URL(url).pathname, scaffold.baseUrl)
  type Grant = { key: import('@deepseek-ai/dsh-document-edit/types').WordCopyId; source: string; callback: string }
  const call = async (grant: Grant, token: string): Promise<unknown> => (await fetch(local(grant.callback), {
    method: 'POST', body: JSON.stringify({ token }),
  })).json() as Promise<unknown>
  const launch = JSON.parse((await frame.locator('[data-grant]').getAttribute('data-grant'))!) as Grant
  expect(Buffer.from(await (await fetch(local(launch.source))).arrayBuffer())).toEqual(original)
  expect(await suggest.isDisabled()).toBe(true)
  await screenshot('empty')
  await instruction.fill('Approve title, use accent3, move and flip the image')
  await frame.locator('body').evaluate((node) => { node.setAttribute('data-pause', '') })
  await suggest.click()
  await expect.poll(() => status.innerText()).toBe('Working…')
  await expect.poll(() => frame.locator('body').getAttribute('data-pause')).toBeNull()
  await screenshot('running')
  await frame.locator('body').evaluate((node) => { node.ownerDocument.dispatchEvent(new Event('resume-slide')) })
  await expect.poll(() => checkbox.isEnabled()).toBe(true)
  expect(await accept.isDisabled()).toBe(true)
  expect(await primary.textContent()).not.toContain('Launch approved')
  expect(await preview.locator('section').textContent()).toContain('Launch approved')
  expect(await panel.locator('ul').ariaSnapshot()).toMatchSnapshot()
  await screenshot('review')
  const disposable = JSON.parse((await preview.locator('[data-grant]').getAttribute('data-grant'))!) as Grant
  expect(disposable.key).not.toBe(launch.key)
  const url = editorOrigin + '/exports/plan.pptx'
  expect(await call(disposable, signed({ key: disposable.key, status: 6, url }, secret))).toEqual({ error: 0 })
  await expect(api.slideExport(agent, disposable.key, signal)).rejects.toMatchObject({ code: 'document-edit/unsupported' })
  expect((await readdir(dir)).filter(name => name.endsWith('.pptx'))).toEqual(['plan.pptx'])
  await frame.getByRole('button', { name: 'Switch page' }).click()
  await checkbox.check()
  await accept.click()
  await expect.poll(() => status.textContent()).toContain('applied')
  expect(await frame.locator('section').textContent()).toContain('Archived baseline')
  await frame.getByRole('button', { name: 'Switch page' }).click()
  await expect.poll(() => frame.locator('section').textContent()).toContain('Launch approved')
  await frame.getByLabel('Owner note').fill('Reviewed by owner')
  await screenshot('applied')
  await button('Undo slide changes').click()
  await expect.poll(() => status.textContent()).toContain('restored')
  expect(await frame.locator('section').textContent()).toContain('Quarterly plan')
  expect(await frame.locator('section').textContent()).toContain('Reviewed by owner')
  expect(await primary.textContent()).not.toContain('"flipH":true')
  await suggest.click()
  await expect.poll(() => checkbox.isEnabled()).toBe(true)
  await frame.getByLabel('Owner note').fill('Owner updated the page')
  await checkbox.check(); await accept.click()
  await expect.poll(() => status.textContent()).toContain('changed')
  expect(await primary.textContent()).not.toContain('Launch approved')
  await page.unroute(editorOrigin + '/web-apps/apps/api/documents/api.js')
  await page.route(editorOrigin + '/**', route => route.abort())
  await suggest.click()
  await expect.poll(() => status.textContent()).toContain('preview unavailable')
  expect(await accept.isDisabled()).toBe(true)
  await button('Reject change').click()
  await button('Find last saved copy').click()
  await expect.poll(() => status.textContent()).toContain('Save in the editor first')
  const saved = await readFile(new URL('../../../scripts/fixtures/office-edit/plan-edited.pptx', import.meta.url))
  let bytes = Buffer.from('invalid PPTX')
  const nativeFetch = globalThis.fetch
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation((target, init) => target instanceof URL && target.href === url
    ? Promise.resolve(new Response(bytes)) : nativeFetch(target, init))
  onTestFinished(() => { mock.mockRestore() })
  const token = signed({ key: launch.key, status: 6, url }, secret)
  expect(await call(launch, 'invalid')).toEqual({ error: 1 })
  expect(await call(launch, token)).toEqual({ error: 1 })
  expect(await api.slideExport(agent, launch.key, signal)).toBeNull()
  bytes = Buffer.from(saved)
  expect(await call(launch, token)).toEqual({ error: 0 })
  expect(await call(launch, token)).toEqual({ error: 0 })
  await button('Find last saved copy').click()
  const download = panel.getByRole('link', { name: 'Download saved PPTX' })
  const href = (await download.getAttribute('href'))!
  expect(href).toBe(await api.slideExport(agent, launch.key, signal))
  const exported = local(href)
  await page.route(href, async (route) => { await route.fulfill({ response: await route.fetch({ url: exported.href }) }) })
  const receiving = page.waitForEvent('download')
  await download.click()
  const received = await receiving
  expect(received.suggestedFilename()).toBe('presentation.pptx')
  const downloaded = await readFile((await received.path()))
  expect(downloaded).toEqual(saved)
  if (process.env.DSH_S19_CAPTURE_DIR) await writeFile(join(process.env.DSH_S19_CAPTURE_DIR, 'downloaded.pptx'), downloaded)
  expect(await readFile(path)).toEqual(original)
  await writeFile(path, saved)
  expect(await call(launch, token)).toEqual({ error: 1 })
  expect((await fetch(exported)).status).toBe(404)
  const events = agent.session.snapshotEvents().filter(e => e.type === 'document-edit/presentation')
  expect(events.flatMap(e => e.data.kind === 'decision' ? [e.data.accept] : [])).toEqual([true, true, false])
  expect(events.filter(e => e.data.kind === 'exported')).toHaveLength(2)
  expect(events.map(({ data }) => {
    if (data.kind === 'proposed') return { kind: data.kind, before: data.before, after: data.after }
    if (data.kind === 'decision') return { kind: data.kind, accept: data.accept }
    return { kind: data.kind, digestMatchesName: data.destination.endsWith('.' + data.sha256 + '.pptx') }
  })).toMatchSnapshot()
}, 120000)
