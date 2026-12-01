/** Exercise a touch-sized office Session through upload, workspace approval and durable history. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, fixtureUserPrompts, launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, revealNavigationDrawer, saveFailureShot } from './support.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/approval-composer/session.v3.jsonl', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/mobile-office-task/approval.expected.md', import.meta.url))

it('submits an attachment, identifies the tool and write target before approval, and reopens the result from recent work', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(OFFICE, 'package.json')],
    replayFixture: FIXTURE, paceMs: 15, compareReplaySession: false,
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ ...devices['iPhone 13'], locale: 'en-US', reducedMotion: 'reduce' })
  onTestFailed(() => saveFailureShot(page, 'mobile-office-task'))
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const editor = page.locator('[data-composer-input]').first()
  expect(await editor.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
  await page.locator('[aria-label^="Access mode"]').tap()
  await page.getByRole('menuitem', { name: 'Read Only' }).tap()
  const upload = { name: 'mobile-report.txt', mimeType: 'text/plain', buffer: Buffer.from('Quarterly results\n') }
  await page.getByRole('button', { name: 'Add files or run commands' }).tap()
  const fileAction = page.getByRole('listbox', { name: 'Trigger suggestions' }).getByRole('option', { name: /^File\b/ })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), fileAction.tap()])
  await chooser.setFiles(upload)
  await page.getByRole('group', { name: 'Pending attachments' }).getByText(upload.name).waitFor()
  const [prompt] = fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))
  await editor.fill(prompt!)
  const send = page.getByRole('button', { name: 'Send message', exact: true })
  await expect.poll(() => send.isEnabled()).toBe(true)
  const settled = scaffold.whenTurnSettled(65_000)
  void settled.catch(() => { /* The awaited turn below reports its original error. */ })
  await send.tap()
  const panel = page.locator('[data-approval-key]')
  await panel.waitFor({ timeout: 30_000 })
  await panel.getByText('bash', { exact: true }).waitFor()
  const detail = panel.getByRole('group', { name: 'Approval details' })
  await expect.poll(() => detail.textContent()).toContain('notes.txt')
  await expect.poll(() => detail.textContent()).toContain('tok63z')
  await compareOrRefreshGolden(EXPECTED, await captureStableAria(page, '[data-approval-key]', scaffold.workspaceCwd), webSnapshotMode())
  const original = page.viewportSize()!
  await page.setViewportSize({ width: original.width, height: 480 })
  const waiting = panel.getByText('Waiting for approval', { exact: true })
  expect((await waiting.boundingBox())!.y).toBeGreaterThanOrEqual(0)
  const decision = panel.getByRole('button', { name: 'Allow once' })
  for (const button of [decision, panel.getByRole('button', { name: 'Reject' })]) {
    const bounds = await button.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(original.width)
    expect(bounds!.y).toBeGreaterThanOrEqual(0)
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(480)
  }
  expect(await detail.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  if (process.env.DSH_MOBILE_OFFICE_CAPTURE) {
    await page.screenshot({ path: join(process.env.DSH_MOBILE_OFFICE_CAPTURE, 'mobile-approval.png') })
  }
  await decision.tap()
  const session = scaffold.ctx.agents.get(await settled)!.session.snapshotEvents()
  const message = session.find(event => event.type === 'user/message' && event.data.source.kind === 'user')
  if (message?.type !== 'user/message') throw new Error('Missing user input in the Session')
  expect(message.data.content.filter(block => block.type === 'file').map(block => block.attachment.name)).toEqual([upload.name])
  expect(await readFile(join(scaffold.workspaceCwd, 'workspace/notes.txt'), 'utf8')).toContain('tok63z')
  const result = page.getByText('DONE', { exact: true }).first()
  await result.waitFor()
  await page.setViewportSize(original)
  await page.reload()
  await revealNavigationDrawer(page, 'en')
  await page.getByRole('button', { name: 'Templates and recent work', exact: true }).tap()
  const recent = page.locator('[data-office-home]').getByRole('listitem').first().getByRole('button')
  await recent.tap()
  await result.waitFor()
  await page.getByText(upload.name, { exact: true }).first().waitFor()
  if (process.env.DSH_MOBILE_OFFICE_CAPTURE) {
    await page.screenshot({ path: join(process.env.DSH_MOBILE_OFFICE_CAPTURE, 'mobile-history.png') })
  }
}, 150_000)
