/** Rendered OAuth management through the shipped office profile and a loopback provider. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { connectFreshWorkspace, connectFreshWorkspaceZh } from './support.ts'
import { launchWebScaffold, captureStableAria, compareOrRefreshGolden, webSnapshotMode } from './scaffold.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/office-connectors', import.meta.url))
const EVIDENCE = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s09', import.meta.url))
it.each(['en', 'zh'] as const)('manages account authorization, cancellation, refresh and revocation in %s', async (language) => {
  const directory = await mkdtemp(join(tmpdir(), 'office-connectors-web-')); onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const overlay = join(directory, 'fixture.patch.yml')
  await writeFile(overlay, JSON.stringify([{ insert: [{ id: 'oauth-browser-fixture', required: true, name: new URL('./fixtures/office-connectors.mjs', import.meta.url).href }] }]))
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
  await region.getByRole('heading', { name: 'Office authorization acceptance provider' }).waitFor()
  await region.getByRole('button', { name: label('Authorize account', '授权账号'), exact: true }).click()
  await region.getByRole('link', { name: label('Continue in browser', '在浏览器中继续') }).waitFor()
  await region.getByRole('button', { name: label('Cancel authorization', '取消授权'), exact: true }).click()
  await region.getByText(label('Authorization cancelled', '授权已取消'), { exact: true }).waitFor()
  const authorize = async () => {
    await region.getByRole('button', { name: label('Authorize account', '授权账号'), exact: true }).click()
    const link = region.getByRole('link', { name: label('Continue in browser', '在浏览器中继续') }); await link.waitFor()
    const url = await link.getAttribute('href'); expect(url).not.toBeNull()
    // Provider consent is simulated; the callback and persisted grant use the real OAuth adapter.
    await page.request.get(url!)
    await region.getByText(label('Connected', '已连接'), { exact: true }).waitFor()
  }
  await authorize()
  await region.getByRole('button', { name: label('Refresh authorization', '刷新授权'), exact: true }).click()
  await expect.poll(() => region.getByRole('button', { name: label('Refresh authorization', '刷新授权'), exact: true }).isEnabled()).toBe(true)
  await region.getByText(label('Available actions', '可用操作'), { exact: true }).click()
  expect(await region.innerText()).not.toContain('browser-private')
  await compareOrRefreshGolden(join(EXPECTED, `connected-${language}.expected.md`), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  await page.getByRole('button', { name: label('Collapse sidebar', '收起侧边栏'), exact: true }).click()
  for (const width of [1440, 600, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      if (process.env.DSH_S09_CAPTURE === '1') { await mkdir(EVIDENCE, { recursive: true }); await page.screenshot({ path: join(EVIDENCE, `connections-${language}-${width}-${colorScheme}.png`) }) }
    }
  }
  await region.getByRole('button', { name: label('Disable', '禁用'), exact: true }).click()
  await region.getByText(label('Disabled', '已禁用'), { exact: true }).waitFor()
  await page.reload(); await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: label('Connections', '连接器'), exact: true }).click()
  await region.getByRole('button', { name: label('Enable', '启用'), exact: true }).click()
  await region.getByText(label('Connected', '已连接'), { exact: true }).waitFor()
  await page.request.post(new URL('/fixture/submit', scaffold.authenticatedUrl).href)
  await region.getByRole('heading', { name: label('Write outcome needs review', '写入结果待核查'), exact: true }).waitFor()
  if (process.env.DSH_S09_CAPTURE === '1') await page.screenshot({ path: join(EVIDENCE, `unknown-${language}.png`) })
  await region.getByRole('button', { name: label('Check external result', '核查外部结果'), exact: true }).click()
  await expect.poll(() => region.getByRole('heading', { name: label('Write outcome needs review', '写入结果待核查'), exact: true }).count()).toBe(0)
  await page.request.post(new URL('/fixture/reject-refresh', scaffold.authenticatedUrl).href)
  await region.getByRole('button', { name: label('Refresh authorization', '刷新授权'), exact: true }).click()
  await region.getByRole('alert').waitFor()
  if (process.env.DSH_S09_CAPTURE === '1') await page.screenshot({ path: join(EVIDENCE, `expired-${language}.png`) })
  await authorize()
  await region.getByRole('button', { name: label('Revoke access', '撤销授权'), exact: true }).click()
  await region.getByRole('button', { name: label('Keep connection', '保留连接'), exact: true }).click()
  await region.getByRole('button', { name: label('Revoke access', '撤销授权'), exact: true }).click()
  await region.getByRole('button', { name: label('Confirm revocation', '确认撤销'), exact: true }).click()
  await region.getByText(label('Revoked', '已撤销'), { exact: true }).waitFor()
  await region.getByRole('button', { name: label('Enable', '启用'), exact: true }).click(); await authorize()
  await region.getByRole('button', { name: label('Manage MCP servers', '管理 MCP 服务'), exact: true }).click()
  await page.getByRole('heading', { name: label('Plugins', '插件'), exact: true }).waitFor()
  expect(errors).toEqual([])
}, 90_000)
