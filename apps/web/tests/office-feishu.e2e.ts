/** Existing management UI rendered with three Feishu families and synthetic account grants. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { connectFreshWorkspace, connectFreshWorkspaceZh } from './support.ts'
import { launchWebScaffold, captureStableAria, compareOrRefreshGolden, webSnapshotMode } from './scaffold.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/office-feishu', import.meta.url))
const EVIDENCE = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s10', import.meta.url))
it.each(['en', 'zh'] as const)('displays three scoped Feishu connections and persists local disablement in %s', async (language) => {
  const directory = await mkdtemp(join(tmpdir(), 'office-feishu-web-')); onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const overlay = join(directory, 'fixture.patch.yml')
  await writeFile(overlay, JSON.stringify([{ insert: [{ id: 'feishu-browser-fixture', required: true, name: new URL('./fixtures/office-feishu.mjs', import.meta.url).href }] }]))
  const scaffold = await launchWebScaffold({ replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true,
    extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)), overlay], extraInstallAnchors: [join(OFFICE, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch(); onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: language === 'en' ? 'en-US' : 'zh-CN' })
  const errors: string[] = []; page.on('pageerror', (error) => { errors.push(error.message) })
  await page.goto(scaffold.authenticatedUrl)
  await (language === 'en' ? connectFreshWorkspace : connectFreshWorkspaceZh)(page, scaffold.workspaceCwd)
  const label = (en: string, zh: string) => language === 'en' ? en : zh
  await page.getByRole('button', { name: label('Connections', '连接器'), exact: true }).click()
  const region = page.getByRole('region', { name: label('Connections', '连接器'), exact: true })
  await region.getByRole('heading', { name: 'Feishu messaging' }).waitFor()
  await expect.poll(() => region.getByText(label('Connected', '已连接'), { exact: true }).count()).toBe(3)
  for (const details of await region.getByText(label('Available actions', '可用操作'), { exact: true }).all()) await details.click()
  const content = await region.innerText()
  for (const name of ['list_events', 'get_event', 'read_document', 'list_messages']) expect(content).toContain(name)
  for (const name of ['send_text', 'append_text', 'create_event', 'browser-feishu-private']) expect(content).not.toContain(name)
  await mkdir(EXPECTED, { recursive: true })
  await compareOrRefreshGolden(join(EXPECTED, `${language}.expected.md`), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  await page.getByRole('button', { name: label('Collapse sidebar', '收起侧边栏'), exact: true }).click()
  for (const [width, colorScheme] of [[1440, 'light'], [390, 'dark']] as const) {
    await page.setViewportSize({ width, height: 1000 }); await page.emulateMedia({ colorScheme })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.DSH_S10_CAPTURE === '1') { await mkdir(EVIDENCE, { recursive: true }); await page.screenshot({ path: join(EVIDENCE, `feishu-${language}-${width}-${colorScheme}.png`), fullPage: true }) }
  }
  const calendar = region.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Feishu calendar' }) })
  await calendar.getByRole('button', { name: label('Disable', '禁用'), exact: true }).click()
  await calendar.getByText(label('Disabled', '已禁用'), { exact: true }).waitFor()
  await page.reload(); await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: label('Connections', '连接器'), exact: true }).click()
  await calendar.getByText(label('Disabled', '已禁用'), { exact: true }).waitFor()
  expect(await region.getByText(label('Connected', '已连接'), { exact: true }).count()).toBe(2)
  expect(errors).toEqual([])
})
