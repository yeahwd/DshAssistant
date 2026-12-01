/** Office composition: uploaded inputs, durable deliveries, file identity, and selected-version downloads. */
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import { pdfFixture } from '../../../packages/client/ui-sidebar-documentpreview/tests/pdf-fixture.ts'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace } from './support.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/office-files/stale.expected.md', import.meta.url))

it('keeps uploads and deliveries Session-owned and refuses to download a stale preview', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-office-files-'))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const override = join(temporary, 'replay.json')
  const call = (name: string, args: object): ReplayEntry => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`office-${name}`), name, arguments: JSON.stringify(args) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ] })
  const script: ReplayEntry[] = [
    call('write', { file_path: 'alpha/report.txt', content: 'SELECTED OFFICE VERSION\n' }),
    call('present', { files: [{ path: 'alpha/report.txt', description: 'Office result' }] }),
    { kind: 'chunks', chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'Your office result is ready.' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ] },
  ]
  await writeFile(override, JSON.stringify(script))
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(OFFICE, 'package.json')],
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/file-upload-round/session.v3.jsonl', import.meta.url)),
    replayOverride: override, compareReplaySession: false,
  })
  onTestFinished(() => scaffold.close())
  const cwd = join(scaffold.workspaceCwd, 'workspace')
  await mkdir(join(cwd, 'alpha'), { recursive: true })
  await mkdir(join(cwd, 'beta'))
  await writeFile(join(cwd, 'beta/report.txt'), 'OTHER DIRECTORY\n')
  const pdf = Buffer.from(pdfFixture())
  const png = await readFile(fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url)))
  await writeFile(join(cwd, 'reference.pdf'), pdf)
  await writeFile(join(cwd, 'reference.png'), png)
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1470, height: 900 } })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const model = page.getByRole('button', { name: /^Select model, current/ })
  await model.click()
  await page.getByRole('menuitem', { name: /^Model\b/ }).click()
  await page.getByRole('menuitemradio', { name: 'DeepSeek-V4-Flash-Vision-Exp' }).click()
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'input.txt', mimeType: 'text/plain', buffer: Buffer.from('OFFICE INPUT\n') },
    { name: 'input.pdf', mimeType: 'application/pdf', buffer: pdf },
    { name: 'input.png', mimeType: 'image/png', buffer: png },
  ])
  await expect.poll(() => page.getByRole('group', { name: 'Pending attachments' }).locator(':scope > *').count()).toBe(3)
  const composer = page.locator('[data-composer-input]').first()
  await composer.fill('Create and present alpha/report.txt for this office task.')
  const send = page.getByRole('button', { name: 'Send message', exact: true })
  await expect.poll(() => send.isEnabled()).toBe(true)
  const settled = scaffold.whenTurnSettled()
  await send.click()
  const sessionId = await settled
  const events = scaffold.ctx.agents.get(sessionId)!.session.snapshotEvents()
  const message = events.find(event => event.type === 'user/message' && event.data.source.kind === 'user')
  expect(message?.type).toBe('user/message')
  if (message?.type !== 'user/message') throw new Error('Uploaded input was not logged')
  expect(message.data.content.filter(block => block.type === 'file').map(block => block.attachment.name)).toEqual(['input.txt', 'input.pdf'])
  expect(message.data.content.some(block => block.type === 'image')).toBe(true)
  expect(events.some(event => event.type === 'deliverables/presented')).toBe(true)
  expect(events.filter(event => event.type === 'tool/result').every(event => !event.data.message.isError)).toBe(true)
  const path = join(cwd, 'alpha/report.txt')
  expect(await readFile(path, 'utf8')).toBe('SELECTED OFFICE VERSION\n')
  await page.locator('[data-presented-file] button').first().click()
  const preview = page.locator('[data-textpreview-state]:visible')
  const body = preview.locator('[data-textpreview-body]')
  await expect.poll(() => body.textContent()).toContain('SELECTED OFFICE VERSION')
  const menu = page.locator('[data-context-menu][role="menu"]')
  const download = async (): Promise<string> => {
    await preview.locator('[data-textpreview-path]').click({ button: 'right' })
    const pending = page.waitForEvent('download')
    await menu.getByRole('menuitem', { name: 'Download', exact: true }).click()
    const result = await pending
    expect(result.suggestedFilename()).toBe('report.txt')
    const saved = await result.path()
    if (saved === null) throw new Error('Browser did not save the download')
    return readFile(saved, 'utf8')
  }
  expect(await download()).toBe('SELECTED OFFICE VERSION\n')
  await preview.locator('[data-textpreview-path]').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Download', exact: true }).waitFor()
  await writeFile(path, 'EXTERNALLY CHANGED VERSION\n')
  await expect.poll(() => body.textContent()).toContain('EXTERNALLY CHANGED VERSION')
  let unexpectedDownload = false
  const unexpected = (): void => { unexpectedDownload = true }
  page.on('download', unexpected)
  await menu.getByRole('menuitem', { name: 'Download', exact: true }).click()
  await page.getByText('The file changed. Refresh the preview and try again.', { exact: true }).waitFor()
  expect(unexpectedDownload).toBe(false)
  page.off('download', unexpected)
  await compareOrRefreshGolden(EXPECTED, [await captureStableAria(page, '[data-textpreview-state]:visible', scaffold.workspaceCwd),
    await captureStableAria(page, '[role="alert"]', scaffold.workspaceCwd)].join('\n'), webSnapshotMode())
  if (process.env['DSH_OFFICE_FILES_CAPTURE'] === '1') {
    const evidence = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s05', import.meta.url))
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme })
      await menu.waitFor({ state: 'detached' })
      await expect.poll(() => page.getByRole('alert').evaluate(node => getComputedStyle(node).opacity)).toBe('1')
      await page.locator('[data-presented-file]').evaluateAll(async (nodes) => {
        await Promise.all(nodes.flatMap(node => node.getAnimations().map(animation => animation.finished)))
      })
      await page.screenshot({ path: join(evidence, `stale-${theme}.png`) })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: join(evidence, 'stale-narrow.png') })
    await page.setViewportSize({ width: 1470, height: 900 })
  }
  await preview.locator('[data-textpreview-tool="reload"]').click()
  await expect.poll(() => body.textContent()).toContain('EXTERNALLY CHANGED VERSION')
  expect(await download()).toBe('EXTERNALLY CHANGED VERSION\n')

  await rename(path, join(cwd, 'alpha/renamed.txt'))
  await preview.locator('[data-textpreview-meta-failed="workspace-file/not-found"]').waitFor()
  expect(await body.textContent()).toContain('EXTERNALLY CHANGED VERSION')
  await preview.locator('[data-files-navigator-toggle]').click()
  const navigator = page.locator('[data-files-navigator]:visible')
  const alpha = navigator.getByRole('button', { name: 'alpha', exact: true })
  if (await alpha.getAttribute('aria-expanded') !== 'true') await alpha.click()
  await navigator.getByRole('button', { name: 'renamed.txt', exact: true }).waitFor()
  expect(await navigator.getByRole('button', { name: 'report.txt', exact: true }).count()).toBe(0)
  await navigator.getByRole('button', { name: 'beta', exact: true }).click()
  await navigator.getByRole('button', { name: 'report.txt', exact: true }).click()
  await expect.poll(() => preview.locator('[data-textpreview-path]').textContent()).toContain('beta/report.txt')
  await expect.poll(() => body.textContent()).toContain('OTHER DIRECTORY')
  if (!(await navigator.isVisible())) await preview.locator('[data-files-navigator-toggle]').click()
  await navigator.getByRole('button', { name: 'reference.pdf', exact: true }).click()
  await preview.getByRole('img', { name: 'PDF page 1', exact: true }).waitFor()
  if (!(await navigator.isVisible())) await preview.locator('[data-files-navigator-toggle]').click()
  await navigator.getByRole('button', { name: 'reference.png', exact: true }).click()
  await preview.locator('img').waitFor()
  await rm(join(cwd, 'reference.png'))
  await preview.locator('[data-textpreview-meta-failed="workspace-file/not-found"]').waitFor()
  expect(await readFile(join(cwd, 'alpha/renamed.txt'), 'utf8')).toBe('EXTERNALLY CHANGED VERSION\n')
})
