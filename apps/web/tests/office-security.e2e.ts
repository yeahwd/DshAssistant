/** Office approval rejection keeps a requested shell write from reaching the filesystem. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import type {} from '@deepseek-ai/dsh-user-approval'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'

it('rejects the requested permission increase and preserves the workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-security-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const override = join(root, 'replay.json')
  const script: ReplayEntry[] = [{ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('office-denied-write'), name: 'bash', arguments: JSON.stringify({
      command: 'printf forbidden > forbidden.txt', description: 'Create the requested file',
      sandbox_permissions: 'workspace-write', justification: 'This task requests a workspace write.',
    }) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ] }, { kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'The requested write was rejected.' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] }]
  await writeFile(override, JSON.stringify(script))
  const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')],
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/approval-composer/session.v3.jsonl', import.meta.url)),
    replayOverride: override, compareReplaySession: false,
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 1000 } })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const workspace = join(scaffold.workspaceCwd, 'workspace')
  await writeFile(join(workspace, 'keep.txt'), 'Keep this file.\n')
  await page.getByRole('heading', { name: 'What can we work on together?' }).waitFor()
  expect(await page.getByRole('button', { name: /cloud assistant|co-edit document/i }).count()).toBe(0)
  await page.locator('[aria-label^="Access mode"]').click()
  await page.getByRole('menuitem', { name: 'Read Only', exact: true }).click()
  await page.locator('[aria-label="Access mode, current: Read Only"]').waitFor()
  await writeComposerDraft(page, page.locator('[data-composer-input]').first(), 'Ask permission to create forbidden.txt.')
  const settled = scaffold.whenTurnSettled()
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  const panel = page.locator('[data-approval-key]')
  await panel.waitFor()
  await expect(readFile(join(workspace, 'forbidden.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  await panel.getByRole('button', { name: 'Reject', exact: true }).click()
  const sessionId = await settled
  const events = scaffold.ctx.agents.get(sessionId)!.session.snapshotEvents()
  expect(events.filter(event => event.type === 'approval/decided').map(event => event.data.outcome)).toEqual(['rejected'])
  await page.getByText('The requested write was rejected.', { exact: true }).waitFor()
  await expect(readFile(join(workspace, 'forbidden.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(workspace, 'keep.txt'), 'utf8')).toBe('Keep this file.\n')
  await page.locator('[aria-label="Access mode, current: Read Only"]').waitFor()
})
