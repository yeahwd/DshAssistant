/** Real office-page expert editing and version-pinned task admission. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import type {} from '@deepseek-ai/dsh-office-experts'
import type {} from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { connectFreshWorkspace, connectFreshWorkspaceZh } from './support.ts'
import { launchWebScaffold, captureStableAria, compareOrRefreshGolden, webSnapshotMode } from './scaffold.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/office-experts', import.meta.url))
const EVIDENCE = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s07', import.meta.url))

it('creates, copies and updates experts, preserves a selected task version and reports missing dependencies', async () => {
  const scaffold = await launchWebScaffold({ replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true, extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))], extraInstallAnchors: [join(OFFICE, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' })
  page.on('pageerror', (error) => { console.error('Expert browser error:', error.message) })
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text().replace(/([?&]token=)[^\s&]+/gu, '$1[redacted]')) })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  await page.getByRole('button', { name: 'Experts', exact: true }).click()
  const region = page.getByRole('region', { name: 'Experts', exact: true })
  await region.getByRole('button', { name: 'Create expert', exact: true }).click()
  await region.getByLabel('Name', { exact: true }).fill('Writing expert')
  await region.getByLabel('Role instructions', { exact: true }).fill('Write concise reports. Preserve {{literal}}. Keep the requested audience and assumptions explicit when writing a long document.')
  await region.getByLabel('Read and modify workspace files').check()
  await compareOrRefreshGolden(join(EXPECTED, 'editor.expected.md'), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  for (const width of [1440, 390]) {
    if (width === 390) await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation =>
      animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
    ))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await region.getByRole('button', { name: 'Save version', exact: true }).scrollIntoViewIfNeeded()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      if (process.env.DSH_OFFICE_CAPTURE === '1') { await mkdir(EVIDENCE, { recursive: true }); await page.screenshot({ path: join(EVIDENCE, `experts-editor-${width}-${colorScheme}.png`) }) }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: 'Open sidebar', exact: true }).first().click()
  await region.getByRole('button', { name: 'Save version', exact: true }).click()
  const writing = region.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Writing expert', exact: true }) })
  await writing.getByRole('button', { name: 'Copy', exact: true }).click()
  await region.getByLabel('Name', { exact: true }).fill('Review expert')
  await region.getByLabel('Role instructions', { exact: true }).fill('Review a proposed report without changing files.')
  await region.getByLabel('Read and modify workspace files').uncheck()
  await region.getByRole('button', { name: 'Save version', exact: true }).click()
  const review = region.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Review expert', exact: true }) })
  await review.getByRole('button', { name: 'Disable', exact: true }).click()
  await expect.poll(() => review.getByRole('button', { name: 'Start task', exact: true }).isDisabled()).toBe(true)
  await review.getByRole('button', { name: 'Enable', exact: true }).click()
  await expect.poll(() => review.getByRole('button', { name: 'Start task', exact: true }).isEnabled()).toBe(true)
  await writing.getByRole('button', { name: 'Start task', exact: true }).click()
  await expect.poll(() => scaffold.ctx.agents.list().filter(agent => agent.session.header.agentPreset?.startsWith('office-expert:')).length).toBe(1)
  const task = scaffold.ctx.agents.list().find(agent => agent.session.header.agentPreset?.startsWith('office-expert:'))
  if (task === undefined) throw new Error('Expert task was not created')
  const selectedPreset = task.session.header.agentPreset
  await page.getByRole('button', { name: 'Experts', exact: true }).click()
  await writing.getByRole('button', { name: 'Edit', exact: true }).click()
  await region.getByLabel('Role instructions', { exact: true }).fill('Updated role for new tasks only.')
  await region.getByLabel('Read and modify workspace files').uncheck()
  await region.getByRole('button', { name: 'Save version', exact: true }).click()
  await writing.getByText('Version 2', { exact: true }).waitFor()
  expect(task.session.header.agentPreset).toBe(selectedPreset)
  expect(scaffold.ctx.tools.schemas(task).map(tool => tool.name)).toContain('write')
  const experts = scaffold.ctx.get('officeExperts')
  if (experts === undefined) throw new Error('Office expert service is unavailable')
  await experts.create({ name: 'Missing dependency', instructions: 'Needs an absent skill.', skills: ['missing-expert-skill'], connectors: [], files: false, shell: false })
  await region.getByRole('button', { name: 'Refresh', exact: true }).click()
  const missing = region.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Missing dependency', exact: true }) })
  await missing.getByRole('button', { name: 'Start task', exact: true }).click()
  await region.getByRole('alert').filter({ hasText: 'missing-expert-skill' }).waitFor()
  await compareOrRefreshGolden(join(EXPECTED, 'missing.expected.md'), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  if (process.env.DSH_OFFICE_CAPTURE === '1') {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: join(EVIDENCE, 'experts-library-1440-light.png') })
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 1000 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation =>
      animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
    ))).toBe(true)
    await region.getByRole('alert').scrollIntoViewIfNeeded()
    const geometry = await region.evaluate(el => ({
      width: el.clientWidth, scroll: el.scrollWidth,
      children: [...el.querySelectorAll('*')].filter(child => child.getBoundingClientRect().right > innerWidth)
        .map(child => ({ tag: child.tagName, width: child.getBoundingClientRect().width, right: child.getBoundingClientRect().right })),
    }))
    expect(geometry.scroll, JSON.stringify(geometry)).toBeLessThanOrEqual(geometry.width)
    await page.screenshot({ path: join(EVIDENCE, 'experts-library-390-dark.png') })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: 'Open sidebar', exact: true }).first().click()
  }
  await writing.getByRole('button', { name: 'Delete', exact: true }).click()
  await writing.getByText('Delete this expert? Its entry will disappear; existing tasks and saved versions remain available.', { exact: true }).waitFor()
  await writing.getByRole('button', { name: 'Delete', exact: true }).last().click()
  await expect.poll(() => writing.count()).toBe(0)
  await page.reload()
  await page.getByRole('button', { name: 'Experts', exact: true }).click()
  await review.getByRole('heading', { name: 'Review expert', exact: true }).waitFor()
  expect(experts.list().some(row => row.current.name === 'Writing expert')).toBe(false)
}, 180_000)

it('keeps the Chinese expert editor usable at constrained widths in both themes', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(OFFICE, 'package.json')],
    replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true,
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  await page.getByRole('button', { name: '专家', exact: true }).click()
  const region = page.getByRole('region', { name: '专家', exact: true })
  await region.getByRole('button', { name: '创建专家', exact: true }).click()
  await region.getByLabel('名称', { exact: true }).fill('面向跨部门业务协作的报告审核专家')
  await region.getByLabel('角色指令', { exact: true }).fill('审阅用户提供的报告，说明结论所依据的事实、假设和缺失资料。保留 {{原始字段}}，不修改文件。')
  await page.getByRole('button', { name: '收起侧边栏', exact: true }).click()
  for (const width of [620, 580, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation =>
      animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
    ))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await region.getByRole('button', { name: '保存版本', exact: true }).scrollIntoViewIfNeeded()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      if (process.env.DSH_OFFICE_CAPTURE === '1') await page.screenshot({ path: join(EVIDENCE, `experts-zh-${width}-${colorScheme}.png`) })
    }
  }
  await region.getByRole('button', { name: '保存版本', exact: true }).click()
  await region.getByRole('heading', { name: '面向跨部门业务协作的报告审核专家', exact: true }).waitFor()
  expect(await region.getByRole('button', { name: '启动任务', exact: true }).isEnabled()).toBe(true)
})
