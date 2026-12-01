/** Real office Loader, browser and filesystem with a controlled editor transport. */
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

const fixture = fileURLToPath(new URL('../../../scripts/fixtures/office-render/color-blocks.docx', import.meta.url))
const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const editorOrigin = 'https://word.s17.invalid'
function signed(payload: object, secret: string): string {
  const body = [JSON.stringify({ alg: 'HS256' }), JSON.stringify(payload)].map(s => Buffer.from(s).toString('base64url')).join('.')
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url')
}

it.each([false, true])('preserves the Word source with private editor configured=%s', async (configured) => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-word-edit-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const secret = randomBytes(32).toString('hex')
  vi.stubEnv('DSH_S17_TEST_JWT', secret)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const patch = join(temp, 'editor.yml')
  await writeFile(patch, configured ? [
    '- id: document-editor-office', '  disabled: false', '  config:', '    editorOrigin: ' + editorOrigin,
    '    deliveryOrigin: https://delivery.s17.invalid', '    secretEnv: DSH_S17_TEST_JWT',
    '    leaseMs: 120000', '    maxFileBytes: 1048576', '    maxOpenFiles: 8', '    requestTimeoutMs: 10000',
  ].join('\n') : '- id: document-editor-office\n  disabled: true\n')
  const responses = join(temp, 'model.json')
  await writeFile(responses, JSON.stringify((configured ? ['READY', 'CRIMSON', 'another change', 'discard this edit'] : ['READY']).map(text => ({ kind: 'chunks', chunks: [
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
  const path = join(dir, 'report.docx')
  const original = await readFile(fixture)
  await writeFile(path, original)
  const settled = scaffold.whenTurnSettled()
  await writeComposerDraft(page, page.locator('[data-composer-input]').first(), 'Reply READY')
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  const agent = scaffold.ctx.agents.get(await settled)!
  const api = scaffold.ctx.documentEdit
  const signal = new AbortController().signal
  const opened = configured ? await api.openWord(agent, path, signal) : undefined
  await page.locator('[data-sidebar-right-expand]').click()
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()
  await page.locator('[data-files-entry="file"]').getByRole('button', { name: 'report.docx', exact: true }).click()
  const menu = page.locator('[data-document-viewer-menu]:visible')
  await menu.click()
  await page.getByRole('menuitem', { name: 'Word editor', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Word editor' })
  await expect.poll(() => panel.getByRole('status').innerText()).toContain(configured ? 'could not confirm' : 'private Word editor is unavailable')
  expect(await panel.ariaSnapshot()).toMatchSnapshot()
  if (process.env.DSH_S17_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S17_CAPTURE_DIR, configured ? 'engine-offline.png' : 'no-deployment.png') })
  expect(await readFile(path)).toEqual(original)
  if (!configured) {
    await expect(api.openWord(agent, path, signal)).rejects.toMatchObject({ code: 'document-edit/unavailable' })
    return
  }
  await page.unroute(editorOrigin + '/**')
  await page.route(editorOrigin + '/web-apps/apps/api/documents/api.js', route => route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(new URL('./fixtures/office/word-sdk.js', import.meta.url)) }))
  await panel.getByRole('button', { name: 'Retry connection' }).click()
  const instruction = panel.getByLabel('Rewrite instruction')
  const frame = panel.frameLocator('iframe')
  const fields = frame.locator('input')
  await fields.first().waitFor()
  expect(await panel.getByRole('button', { name: 'Rewrite selection' }).isDisabled()).toBe(true)
  const capture = async (name: string) => {
    if (process.env.DSH_S17_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S17_CAPTURE_DIR, name + '.png') })
  }
  await capture('controlled-empty')
  await instruction.fill('Rewrite the selected text')
  await fields.nth(1).focus()
  await frame.locator('body').evaluate((node) => { node.setAttribute('data-hold-word-command', '') })
  await panel.getByRole('button', { name: 'Rewrite selection' }).click()
  await expect.poll(() => panel.getByRole('status').innerText()).toBe('Working…')
  await expect.poll(() => frame.locator('body').getAttribute('data-hold-word-command')).toBeNull()
  await capture('controlled-running')
  await frame.locator('body').evaluate((node) => { node.ownerDocument.dispatchEvent(new Event('release-word-command')) })
  await panel.locator('ins').waitFor()
  expect(await panel.locator('ins').textContent()).toBe('CRIMSON')
  if (process.env.DSH_S17_CAPTURE_DIR) await panel.screenshot({ path: join(process.env.DSH_S17_CAPTURE_DIR, 'controlled-review.png') })
  await fields.first().focus()
  await panel.getByRole('button', { name: 'Accept change' }).click()
  await expect.poll(() => fields.nth(1).inputValue()).toBe('CRIMSON')
  expect(await fields.first().inputValue()).toBe('RED')
  await capture('controlled-applied')
  await panel.getByRole('button', { name: 'Rewrite selection' }).click()
  await panel.locator('ins').waitFor()
  await fields.first().fill('concurrent')
  await panel.getByRole('button', { name: 'Accept change' }).click()
  await expect.poll(() => panel.getByRole('status').innerText()).toContain('paragraph changed')
  await panel.getByRole('button', { name: 'Rewrite selection' }).click()
  await panel.locator('ins').waitFor()
  await panel.getByRole('button', { name: 'Reject change' }).click()
  await panel.getByRole('button', { name: 'Export DOCX copy' }).click()
  expect(await panel.getByRole('link', { name: 'Download copy' }).getAttribute('href')).toBe(editorOrigin + '/exports/working-copy.docx')
  expect(await readFile(path)).toEqual(original)
  const launch = opened!
  const settings = JSON.parse(launch.configJson) as { document: { url: string }; editorConfig: { callbackUrl: string } }
  const source = new URL(settings.document.url).pathname
  const callback = new URL(settings.editorConfig.callbackUrl).pathname
  const local = (path: string) => new URL(path, scaffold.baseUrl)
  expect(await (await fetch(local(source))).arrayBuffer().then(bytes => Buffer.from(bytes))).toEqual(original)
  expect((await fetch(local(source.replace(/\/[^/]+\/source$/, '/unknown/source')))).status).toBe(404)
  const call = async (token: string): Promise<unknown> => (await fetch(local(callback), { method: 'POST', body: JSON.stringify({ token }) })).json() as Promise<unknown>
  const exportUrl = editorOrigin + '/exports/working-copy.docx'
  const exported = await readFile(fileURLToPath(new URL('../../../packages/bundle/web-app/tests/fixtures/document-conversion.docx', import.meta.url)))
  const nativeFetch = globalThis.fetch
  const mocked = vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => url instanceof URL && url.href === exportUrl
    ? Promise.resolve(new Response(exported)) : nativeFetch(url, options))
  onTestFinished(() => { mocked.mockRestore() })
  const token = signed({ key: launch.key, status: 2, url: exportUrl }, secret)
  expect(await call('invalid')).toEqual({ error: 1 })
  expect(await call(signed({ key: launch.key, status: 2, url: 'https://other.invalid/word' }, secret))).toEqual({ error: 1 })
  expect(await call(token)).toEqual({ error: 0 })
  expect(await call(token)).toEqual({ error: 0 })
  const copies = (await readdir(dir)).filter(name => /^report\.[a-f\d]{64}\.docx$/.test(name))
  expect(copies).toHaveLength(1)
  expect(await readFile(join(dir, copies[0]!))).toEqual(exported)
  expect(await readFile(path)).toEqual(original)
  await writeFile(join(dir, copies[0]!), original)
  expect(await call(token)).toEqual({ error: 1 })
  expect(await readFile(join(dir, copies[0]!))).toEqual(original)
  await writeFile(path, exported)
  await expect(api.checkWord(agent, launch.key, signal)).rejects.toMatchObject({ code: 'document-edit/conflict' })
  expect(await call(token)).toEqual({ error: 1 })
  expect((await fetch(local(source))).status).toBe(404)
  expect(await readFile(path)).toEqual(exported)
  const events = agent.session.snapshotEvents().filter(e => e.type === 'document-edit/word')
  expect(events.flatMap(e => e.data.kind === 'decision' ? [e.data.accept] : [])).toEqual([true, true, false])
  expect(events.filter(e => e.data.kind === 'exported')).toHaveLength(2)
  expect(events.at(-1)?.data.kind).toBe('export-intent')
}, 120000)
