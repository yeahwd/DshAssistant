/** Office Markdown edits through a real Loader, Chromium and a keyless response stream. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'
import type {} from '@deepseek-ai/dsh-document-edit'

it('restores Markdown reviews and checked writes across a browser reload', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-markdown-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const override = join(temp, 'responses.json')
  await writeFile(override, JSON.stringify(['READY', 'updated passage', 'stale suggestion'].map(text => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' }, { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] }))))
  const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')],
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url)), replayOverride: override, compareReplaySession: false,
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12000)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const path = join(scaffold.workspaceCwd, 'workspace', 'notes.md')
  const initial = '\uFEFF😀\r\nsame\r\nsame\r\n'
  await writeFile(path, initial)
  const settled = scaffold.whenTurnSettled()
  await writeComposerDraft(page, page.locator('[data-composer-input]').first(), 'Reply READY')
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  const session = await settled
  const agent = scaffold.ctx.agents.get(session)!
  const signal = new AbortController().signal
  const api = scaffold.ctx.documentEdit
  expect((await api.open(agent, path, signal)).text).toBe('😀\nsame\nsame\n')
  await page.locator('[data-sidebar-right-expand]').click()
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()
  await page.locator('[data-files-entry="file"]').getByRole('button', { name: 'notes.md', exact: true }).click()
  await page.locator('[data-document-viewer-menu]:visible').click()
  await page.getByRole('menuitem', { name: 'Markdown editor', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Markdown editor' })
  const field = editor.getByLabel('Markdown text')
  await field.fill('📝\nsame\nsame\n')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  const manual = initial.replace('😀', '📝')
  await expect.poll(() => readFile(path, 'utf8')).toBe(manual)
  await expect.poll(() => editor.getByRole('status').innerText()).toBe('Saved')
  await field.focus()
  await field.evaluate((node) => { const field = node as HTMLTextAreaElement; field.setSelectionRange(8, 8) })
  for (let i = 0; i < 'same'.length; i++) await field.press('Shift+ArrowRight')
  await editor.getByLabel('Rewrite instruction').fill('Update the passage')
  await editor.getByRole('button', { name: 'Rewrite selection' }).click()
  await editor.locator('ins').waitFor()
  expect(await editor.locator('del').textContent()).toBe('same')
  expect(await readFile(path, 'utf8')).toBe(manual)
  expect(await editor.ariaSnapshot()).toMatchSnapshot('selected Markdown review')
  async function reopenEditor(): Promise<void> {
    await page.reload()
    const viewer = page.locator('[data-document-viewer-menu]:visible')
    await viewer.waitFor()
    if ((await viewer.innerText()) !== 'Markdown editor') {
      await viewer.click()
      await page.getByRole('menuitem', { name: 'Markdown editor', exact: true }).click()
    }
  }
  await reopenEditor()
  await editor.locator('ins').waitFor()
  expect(await editor.locator('ins').textContent()).toBe('updated passage')
  await editor.getByRole('button', { name: 'Accept change' }).click()
  const updated = '\uFEFF📝\r\nsame\r\nupdated passage\r\n'
  await expect.poll(() => readFile(path, 'utf8')).toBe(updated)
  await editor.getByRole('button', { name: 'Undo saved change' }).click()
  await expect.poll(() => readFile(path, 'utf8')).toBe(manual)
  await editor.getByRole('button', { name: 'Redo saved change' }).click()
  await expect.poll(() => readFile(path, 'utf8')).toBe(updated)
  await expect.poll(() => editor.getByRole('status').innerText()).toBe('Saved')
  await field.fill('local draft survives reload')
  await reopenEditor()
  await expect.poll(() => field.inputValue()).toBe('local draft survives reload')
  await expect.poll(() => editor.getByRole('status').innerText()).toBe('Unsaved changes')
  expect(await readFile(path, 'utf8')).toBe(updated)
  const disk = await api.open(agent, path, signal)
  const review = await api.suggest(agent, path, disk.version, 3, 7, 'Change this passage', signal)
  expect(review.proposal?.before).toBe('same')
  await writeFile(path, 'external')
  await expect(api.decide(agent, path, review.proposal!.id, true, signal)).rejects.toMatchObject({ code: 'document-edit/conflict' })
  await expect(api.save(agent, path, disk.version, 'stale', signal)).rejects.toMatchObject({ code: 'document-edit/conflict' })
  expect(await readFile(path, 'utf8')).toBe('external')
  const cancelled = AbortSignal.abort()
  await expect(api.open(agent, path, cancelled)).rejects.toThrow()
  const latest = await api.open(agent, path, signal)
  const writes = await Promise.allSettled(['first', 'second'].map(value => api.save(agent, path, latest.version, value, signal)))
  expect(writes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(writes.filter(result => result.status === 'rejected')).toHaveLength(1)
  expect(['first', 'second']).toContain(await readFile(path, 'utf8'))
  const events = agent.session.snapshotEvents()
  const requests = events.filter(event => event.type === 'document-edit/request')
  expect(requests.map(event => ({ span: [event.data.start, event.data.end], selection: event.data.messages[0]?.content }))).toMatchSnapshot('tool-free model requests')
  expect(events.flatMap(event => event.type === 'document-edit/change' ? [event.data.kind === 'written' || event.data.kind === 'intent'
    ? [event.data.kind, event.data.action] : [event.data.kind]] : [])).toMatchSnapshot('file intents and completed writes')
}, 150000)
