/** Memory management through the real office Loader, generated Remote API and browser page. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { chromium } from 'playwright'
import type {} from '@deepseek-ai/dsh-personal-memory'
import { expect, it, onTestFinished } from 'vitest'
import { connectFreshWorkspace, connectFreshWorkspaceZh } from './support.ts'
import { launchWebScaffold, captureStableAria, compareOrRefreshGolden, webSnapshotMode } from './scaffold.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const expected = fileURLToPath(new URL('./expected/office-memory', import.meta.url))
const evidence = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s14/supplement', import.meta.url))

it('saves, corrects, disables and deletes scoped memories while preserving conflicts and rejecting credentials', async () => {
  const scaffold = await launchWebScaffold({
    replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true,
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))], extraInstallAnchors: [join(office, 'package.json')],
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  await page.getByRole('button', { name: 'Memory', exact: true }).click()
  const region = page.getByRole('region', { name: 'Memory', exact: true })
  await region.getByText('No saved memories in this scope.', { exact: true }).waitFor()
  await compareOrRefreshGolden(join(expected, 'empty.expected.md'), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  await region.getByRole('button', { name: 'Add memory', exact: true }).click()
  await region.getByLabel('Topic', { exact: true }).fill('report format')
  await region.getByLabel('Fact', { exact: true }).fill('Keep reports concise and preserve {{literal}}.')
  await region.getByLabel('Fact', { exact: true }).focus()
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
  for (const width of [1440, 620, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await region.getByLabel('Fact', { exact: true }).inputValue()).toBe('Keep reports concise and preserve {{literal}}.')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await region.getByRole('button', { name: 'Save memory', exact: true }).scrollIntoViewIfNeeded()
      if (process.env.DSH_OFFICE_CAPTURE === '1') { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: join(evidence, `memory-${width}-${colorScheme}.png`) }) }
      if (process.env.DSH_OFFICE_CAPTURE === '1' && width === 390) {
        await region.getByRole('heading', { name: 'Memory', exact: true }).scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(evidence, `memory-${width}-${colorScheme}-top.png`) })
      }
    }
  }
  await region.getByRole('button', { name: 'Save memory', exact: true }).click()
  await region.getByRole('heading', { name: 'report format', exact: true }).waitFor()
  const memory = scaffold.ctx.personalMemory
  expect(await region.getByLabel('Allow memory candidates (trial)', { exact: true }).isChecked()).toBe(false)
  await region.getByLabel('Allow memory candidates (trial)', { exact: true }).click()
  await expect.poll(() => memory.read({ kind: 'personal' }).extractionEnabled).toBe(true)
  const candidateAgent = await scaffold.ctx.agents.create({ sessionId: SessionId('browser-memory-candidate'),
    agentOptions: { provider: 'deepseek', model: 'deepseek-chat' }, meta: { cwd: scaffold.workspaceCwd } })
  onTestFinished(() => candidateAgent.dispose())
  const signal = new AbortController().signal
  const toolSet = await scaffold.ctx.tools.resolve({ agent: candidateAgent.agent, signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } })
  try {
    const result = await scaffold.ctx.tools.execute({ agent: candidateAgent.agent, signal, toolSet,
      calls: [{ type: 'tool-call', id: ToolCallId('browser-proposal'), name: 'propose_memory', arguments: JSON.stringify({
        scope: 'personal', revision: memory.read({ kind: 'personal' }).revision, topic: 'heading style', text: 'Prefer short headings.',
      }) }],
    })
    expect(result.results[0]?.result.isError).toBe(false)
  } finally { toolSet.dispose() }
  await region.getByRole('button', { name: 'Refresh', exact: true }).click()
  await region.getByText('Awaiting review · not used', { exact: true }).waitFor()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await region.getByRole('button', { name: 'Confirm and use', exact: true }).scrollIntoViewIfNeeded()
    if (process.env.DSH_OFFICE_CAPTURE === '1') await page.screenshot({ path: join(evidence, `extraction-candidate-${colorScheme}.png`) })
  }
  await region.getByRole('button', { name: 'Confirm and use', exact: true }).click()
  await expect.poll(() => memory.read({ kind: 'personal' }).entries.find(entry => entry.topic === 'heading style')?.pending).toBeUndefined()
  await region.getByLabel('Allow memory candidates (trial)', { exact: true }).click()
  await expect.poll(() => memory.read({ kind: 'personal' }).extractionEnabled).toBe(false)
  expect(memory.read({ kind: 'personal' }).entries[0]?.text).toContain('{{literal}}')
  await region.getByRole('button', { name: 'Correct', exact: true }).first().click()
  await region.getByLabel('Fact', { exact: true }).fill('Prefer bullet lists.')
  await region.getByRole('button', { name: 'Save memory', exact: true }).click()
  await region.locator('article').filter({ has: page.getByRole('heading', { name: 'report format', exact: true }) }).getByText('Revision 2', { exact: true }).waitFor()
  await region.getByRole('button', { name: 'Disable', exact: true }).first().click()
  await region.getByRole('button', { name: 'Enable', exact: true }).waitFor()
  expect(memory.read({ kind: 'personal' }).entries[0]?.enabled).toBe(false)
  await region.getByRole('button', { name: 'Enable', exact: true }).click()
  await region.getByRole('button', { name: 'Disable', exact: true }).first().waitFor()
  const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
  await region.getByLabel('Memory scope', { exact: true }).selectOption(workspace.id)
  await region.getByText('No saved memories in this scope.', { exact: true }).waitFor()
  await region.getByRole('button', { name: 'Add memory', exact: true }).click()
  await region.getByLabel('Topic', { exact: true }).fill('project fact')
  await region.getByLabel('Fact', { exact: true }).fill('This project uses green.')
  await region.getByRole('button', { name: 'Save memory', exact: true }).click()
  await region.getByRole('heading', { name: 'project fact', exact: true }).waitFor()
  await region.getByRole('button', { name: 'Correct', exact: true }).first().click()
  await region.getByLabel('Fact', { exact: true }).fill('Retained conflicting draft.')
  await memory.setEnabled({ kind: 'workspace', workspaceId: workspace.id }, 1, false)
  await region.getByRole('button', { name: 'Save memory', exact: true }).click()
  await region.getByRole('alert').filter({ hasText: 'Memory changed elsewhere.' }).waitFor()
  expect(await region.getByLabel('Fact', { exact: true }).inputValue()).toBe('Retained conflicting draft.')
  await compareOrRefreshGolden(join(expected, 'conflict.expected.md'), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  await region.getByRole('button', { name: 'Cancel', exact: true }).click()
  await region.getByRole('button', { name: 'Refresh', exact: true }).click()
  await region.getByText('Recall disabled for this scope', { exact: true }).waitFor()
  await region.getByRole('button', { name: 'Enable this scope', exact: true }).click()
  await region.getByText('Recall enabled for this scope', { exact: true }).waitFor()
  await region.getByRole('button', { name: 'Add memory', exact: true }).click()
  await region.getByLabel('Topic', { exact: true }).fill('secret')
  await region.getByLabel('Fact', { exact: true }).fill('password: never-save-this')
  await region.getByRole('button', { name: 'Save memory', exact: true }).click()
  await region.getByRole('alert').filter({ hasText: 'This looks like sensitive information' }).waitFor()
  expect(memory.read({ kind: 'workspace', workspaceId: workspace.id }).entries).toHaveLength(1)
  await region.getByRole('button', { name: 'Cancel', exact: true }).click()
  await region.getByRole('button', { name: 'Delete', exact: true }).click()
  expect(memory.read({ kind: 'workspace', workspaceId: workspace.id }).entries).toHaveLength(1)
  await region.getByRole('button', { name: 'Delete', exact: true }).last().click()
  await region.getByText('No saved memories in this scope.', { exact: true }).waitFor()
  await page.reload()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: 'Memory', exact: true }).click()
  await region.getByRole('heading', { name: 'report format', exact: true }).waitFor()
  expect(errors).toEqual([])
}, 180_000)

it('keeps the Chinese memory editor readable at the minimum viewport in both themes', async () => {
  const scaffold = await launchWebScaffold({ replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true,
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))], extraInstallAnchors: [join(office, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  await page.getByRole('button', { name: '记忆', exact: true }).click()
  const region = page.getByRole('region', { name: '记忆', exact: true })
  await region.getByRole('button', { name: '添加记忆', exact: true }).click()
  await region.getByLabel('主题', { exact: true }).fill('跨部门协作报告的阅读偏好')
  await region.getByLabel('事实', { exact: true }).fill('报告先说明结论，再分别列出证据与尚待确认的条件。')
  await page.getByRole('button', { name: '收起侧边栏', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 1000 })
  await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await region.getByRole('button', { name: '保存记忆', exact: true }).scrollIntoViewIfNeeded()
    if (process.env.DSH_OFFICE_CAPTURE === '1') await page.screenshot({ path: join(evidence, `memory-zh-390-${colorScheme}.png`) })
  }
  await region.getByRole('button', { name: '保存记忆', exact: true }).click()
  await region.getByRole('heading', { name: '跨部门协作报告的阅读偏好', exact: true }).waitFor()
})
