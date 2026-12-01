/** Real office Loader, browser and filesystem with a controlled spreadsheet SDK. */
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

const fixture = fileURLToPath(new URL('../../../scripts/fixtures/office-edit/budget.xlsx', import.meta.url))
const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const editorOrigin = 'https://sheet.s18.invalid'
function signed(payload: object, secret: string): string {
  const body = [JSON.stringify({ alg: 'HS256' }), JSON.stringify(payload)].map(s => Buffer.from(s).toString('base64url')).join('.')
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url')
}

it.each([false, true])('reviews workbook cells and preserves the XLSX source with private editor configured=%s', async (configured) => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-sheet-edit-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const secret = randomBytes(32).toString('hex')
  vi.stubEnv('DSH_S18_TEST_JWT', secret)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const patch = join(temp, 'editor.yml')
  await writeFile(patch, configured ? [
    '- id: document-editor-office', '  disabled: false', '  config:', '    editorOrigin: ' + editorOrigin,
    '    deliveryOrigin: https://delivery.s18.invalid', '    secretEnv: DSH_S18_TEST_JWT',
    '    leaseMs: 120000', '    maxFileBytes: 1048576', '    maxOpenFiles: 8', '    requestTimeoutMs: 10000',
  ].join('\n') : '- id: document-editor-office\n  disabled: true\n')
  const responses = join(temp, 'model.json')
  await writeFile(responses, JSON.stringify((configured ? ['READY', ...Array<string>(3).fill('[[5,{"formula":"=B2*$B$4+2"}]]')] : ['READY']).map(text => ({ kind: 'chunks', chunks: [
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
  const path = join(dir, 'budget.xlsx')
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
  await page.locator('[data-files-entry="file"]').getByRole('button', { name: 'budget.xlsx', exact: true }).click()
  const menu = page.locator('[data-document-viewer-menu]:visible')
  await menu.click()
  await page.getByRole('menuitem', { name: 'Spreadsheet editor', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Spreadsheet editor' })
  await expect.poll(() => panel.getByRole('status').innerText()).toContain(configured ? 'could not confirm' : 'private spreadsheet editor is unavailable')
  expect(await panel.ariaSnapshot()).toMatchSnapshot()
  if (process.env.DSH_S18_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S18_CAPTURE_DIR, configured ? 'engine-offline.png' : 'no-deployment.png') })
  expect(await readFile(path)).toEqual(original)
  if (!configured) {
    await expect(api.openWorkbook(agent, path, signal)).rejects.toMatchObject({ code: 'document-edit/unavailable' })
    return
  }
  await page.unroute(editorOrigin + '/**')
  await page.route(editorOrigin + '/web-apps/apps/api/documents/api.js', route => route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(new URL('./fixtures/office/workbook-sdk.js', import.meta.url)) }))
  await panel.getByRole('button', { name: 'Retry connection' }).click()
  const instruction = panel.getByLabel('Cell edit instruction')
  const frame = panel.frameLocator('iframe')
  const fields = frame.locator('input')
  await fields.first().waitFor()
  expect(await panel.getByRole('button', { name: 'Suggest cell changes' }).isDisabled()).toBe(true)
  const screenshot = async (name: string) => {
    if (process.env.DSH_S18_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S18_CAPTURE_DIR, name + '.png') })
  }
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const status = panel.getByRole('status').last()
  const suggest = button('Suggest cell changes')
  const accept = button('Accept change')
  const undo = button('Undo cell changes')
  const note = 'Set B2 to five and add two to the formula in C2'
  await screenshot('empty')
  await instruction.fill(note)
  await frame.locator('body').evaluate((body) => { body.setAttribute('data-pause', '') })
  await suggest.click()
  await expect.poll(() => status.textContent()).toBe('Working…')
  await expect.poll(() => frame.locator('body').getAttribute('data-pause')).toBeNull()
  await screenshot('running')
  await frame.locator('body').evaluate((body) => { body.ownerDocument.dispatchEvent(new Event('resume-sheet')) })
  await accept.waitFor()
  expect(await panel.locator('table').ariaSnapshot()).toMatchSnapshot()
  await screenshot('review')
  await fields.nth(1).fill('Forecast')
  await frame.getByRole('button', { name: 'Move selection' }).click()
  await accept.click()
  await expect.poll(() => frame.locator('output').textContent()).toBe('[5,"=B2*$B$4+2",22,23,""]')
  await screenshot('applied')
  await undo.click()
  await expect.poll(() => frame.locator('output').textContent()).toBe('[3,"=B2*$B$4",12,13,""]')
  await expect.poll(() => status.textContent()).toContain('restored')
  await button('List charts').click()
  await button('Budget totals').click()
  await expect.poll(() => frame.locator('output').textContent()).toContain('"Budget totals"')
  await frame.getByRole('button', { name: 'Move selection' }).click()
  await suggest.click()
  await accept.waitFor()
  await fields.first().fill('7')
  await accept.click()
  await expect.poll(() => status.textContent()).toContain('changed')
  expect(await fields.first().inputValue()).toBe('7')
  await suggest.click()
  await button('Reject change').click()
  expect(await fields.first().inputValue()).toBe('7')
  await button('Find last saved copy').click()
  await expect.poll(() => status.textContent()).toContain('Save in the editor first')
  expect(await readFile(path)).toEqual(original)

  const launch = JSON.parse((await frame.locator('[data-grant]').getAttribute('data-grant'))!) as {
    key: import('@deepseek-ai/dsh-document-edit/types').WordCopyId
    source: string
    callback: string
  }
  const local = (url: string) => new URL(new URL(url).pathname, scaffold.baseUrl)
  expect(Buffer.from(await (await fetch(local(launch.source))).arrayBuffer())).toEqual(original)
  const call = async (token: string): Promise<unknown> => (await fetch(local(launch.callback), {
    method: 'POST', body: JSON.stringify({ token }),
  })).json() as Promise<unknown>
  const saved = await readFile(fileURLToPath(new URL('../../../scripts/fixtures/office-edit/budget-edited.xlsx', import.meta.url)))
  const url = editorOrigin + '/exports/budget.xlsx'
  let bytes = Buffer.from('invalid')
  const nativeFetch = globalThis.fetch
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation((target, init) => target instanceof URL && target.href === url
    ? Promise.resolve(new Response(bytes)) : nativeFetch(target, init))
  onTestFinished(() => { mock.mockRestore() })
  const token = signed({ key: launch.key, status: 6, url }, secret)
  expect(await call('invalid')).toEqual({ error: 1 })
  expect(await call(token)).toEqual({ error: 1 })
  expect(await api.workbookExport(agent, launch.key, signal)).toBeNull()
  bytes = Buffer.from(await readFile(new URL('../../../scripts/fixtures/office-render/color-blocks.xlsx', import.meta.url)))
  expect(await call(token)).toEqual({ error: 1 })
  expect(await api.workbookExport(agent, launch.key, signal)).toBeNull()
  expect((await readdir(dir)).filter(name => /^budget\.[a-f\d]{64}\.xlsx$/.test(name))).toHaveLength(0)
  bytes = Buffer.from(saved)
  expect(await call(token)).toEqual({ error: 0 })
  expect(await call(token)).toEqual({ error: 0 })
  await button('Find last saved copy').click()
  const download = panel.getByRole('link', { name: 'Download saved XLSX' })
  await download.waitFor()
  const href = (await download.getAttribute('href'))!
  expect(href).toBe(await api.workbookExport(agent, launch.key, signal))
  const exported = local(href)
  const response = await fetch(exported)
  expect(response.headers.get('Content-Disposition')).toContain('.xlsx')
  expect(Buffer.from(await response.arrayBuffer())).toEqual(saved)
  await page.route(href, async (route) => { await route.fulfill({ response: await route.fetch({ url: exported.href }) }) })
  const receiving = page.waitForEvent('download')
  await download.click()
  const received = await receiving
  expect(received.suggestedFilename()).toBe('workbook.xlsx')
  const downloaded = await readFile((await received.path()))
  expect(downloaded).toEqual(saved)
  if (process.env.DSH_S18_CAPTURE_DIR) await writeFile(join(process.env.DSH_S18_CAPTURE_DIR, 'downloaded.xlsx'), downloaded)
  expect((await readdir(dir)).filter(name => /^budget\.[a-f\d]{64}\.xlsx$/.test(name))).toHaveLength(1)
  expect(await readFile(path)).toEqual(original)
  await writeFile(path, saved)
  await expect(api.checkWord(agent, launch.key, signal)).rejects.toMatchObject({ code: 'document-edit/conflict' })
  expect(await call(token)).toEqual({ error: 1 })
  expect((await fetch(exported)).status).toBe(404)
  const events = agent.session.snapshotEvents().filter(e => e.type === 'document-edit/workbook')
  expect(events.flatMap(e => e.data.kind === 'decision' ? [e.data.accept] : [])).toEqual([true, true, false])
  expect(events.filter(e => e.data.kind === 'exported')).toHaveLength(2)
  expect(events.map(({ data }) => {
    if (data.kind === 'proposed') return { kind: data.kind, before: data.before, after: data.after }
    if (data.kind === 'decision') return { kind: data.kind, accept: data.accept }
    return { kind: data.kind, digestMatchesName: data.destination.endsWith('.' + data.sha256 + '.xlsx') }
  })).toMatchSnapshot()
}, 120000)
