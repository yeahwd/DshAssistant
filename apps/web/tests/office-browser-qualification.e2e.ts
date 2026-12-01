/** Selectable desktop-browser acceptance over the real office composition and authored model replies. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit, type Browser } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'

const selected = process.env.DSH_OFFICE_BROWSER ?? 'chromium'
async function launch(): Promise<Browser> {
  switch (selected) {
    case 'chromium': return chromium.launch()
    case 'msedge': return chromium.launch({ channel: 'msedge' })
    case 'webkit': return webkit.launch()
    case 'firefox': return firefox.launch()
    default: throw new Error(`Unsupported DSH_OFFICE_BROWSER: ${selected}`)
  }
}

it(`creates, downloads and continues an office task after page reload in ${selected}`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-browser-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const override = join(root, 'replay.json')
  let callIndex = 0
  const call = (name: string, args: object): ReplayEntry => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(`browser-${callIndex++}`), name, arguments: JSON.stringify(args) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ] })
  const reply = (text: string): ReplayEntry => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] })
  await writeFile(override, JSON.stringify([
    call('write', { file_path: 'report.txt', content: 'BROWSER-ORIGINAL\n' }),
    call('present', { files: [{ path: 'report.txt', description: 'Original office file' }] }), reply('BROWSER-CREATED'),
    call('write', { file_path: 'report.txt', content: 'BROWSER-ORIGINAL\nBROWSER-EDITED\n' }),
    call('present', { files: [{ path: 'report.txt', description: 'Updated office file' }] }), reply('BROWSER-UPDATED'),
  ]))
  const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')],
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url)),
    replayOverride: override, compareReplaySession: false,
  })
  onTestFinished(() => scaffold.close())
  const browser = await launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 1000 } })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const workspace = join(scaffold.workspaceCwd, 'workspace')
  await writeFile(join(workspace, 'keep.txt'), 'Keep this file.\n')
  const sessions = []
  for (const [prompt, response, expected] of [
    ['Create and deliver report.txt.', 'BROWSER-CREATED', 'BROWSER-ORIGINAL\n'],
    ['Append the review line to report.txt and deliver it.', 'BROWSER-UPDATED', 'BROWSER-ORIGINAL\nBROWSER-EDITED\n'],
  ]) {
    await writeComposerDraft(page, page.locator('[data-composer-input]').first(), prompt!)
    const settled = scaffold.whenTurnSettled()
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    sessions.push(await settled)
    await page.getByText(response!, { exact: true }).waitFor()
    expect(await readFile(join(workspace, 'report.txt'), 'utf8')).toBe(expected)
    await page.locator('[data-presented-file]').last().getByRole('button').first().click()
    const preview = page.locator('[data-textpreview-state]:visible')
    await expect.poll(() => preview.locator('[data-textpreview-body]').textContent()).toContain(expected!.trim())
    await preview.locator('[data-textpreview-path]').click({ button: 'right' })
    const pending = page.waitForEvent('download')
    await page.locator('[data-context-menu][role="menu"]').getByRole('menuitem', { name: 'Download', exact: true }).click()
    const download = await pending
    const path = await download.path()
    expect(path).not.toBeNull()
    expect(await readFile(path, 'utf8')).toBe(expected)
    await page.reload()
    await page.getByText(response!, { exact: true }).waitFor()
  }
  expect(sessions[0]).toBe(sessions[1])
  expect(await readFile(join(workspace, 'keep.txt'), 'utf8')).toBe('Keep this file.\n')
  const events = scaffold.ctx.agents.get(sessions[0]!)!.session.snapshotEvents()
  expect(events.filter(event => event.type === 'turn/end').map(event => event.data.reason.kind)).toEqual(['completed', 'completed'])
  if (process.env.DSH_S13_CAPTURE === '1') {
    await page.screenshot({ path: fileURLToPath(new URL(`../../../docs/scratch/workbuddy/evidence/s13/browser-${selected}.png`, import.meta.url)), animations: 'disabled' })
  }
})
