/** Real office page, source identity and browser resource validation. */
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import type {} from '@deepseek-ai/dsh-library'
import type {} from '@deepseek-ai/dsh-workspace'
import { expect, it, onTestFinished } from 'vitest'
import { connectFreshWorkspace, connectFreshWorkspaceZh } from './support.ts'
import { launchWebScaffold, captureStableAria, compareOrRefreshGolden, webSnapshotMode } from './scaffold.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const expected = fileURLToPath(new URL('./expected/office-library', import.meta.url))
const evidence = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s15', import.meta.url))
const labels = {
  'category': ['Category', '分类'],
  'citationFailed': ['This citation could not be verified. The file may have changed, been removed, or lost access. Search again.', '无法验证此引用，文件可能已修改、移除或失去访问权限，请重新搜索'],
  'close': ['Close citation', '关闭引用'],
  'confirm': ['Remove this registration? The original file and conversation history are kept.', '移除此来源？原文件和会话历史会保留'],
  'empty': ['No sources imported in this workspace.', '这个项目尚未导入资料'],
  'failed': ['Could not finish. Refresh before retrying; your input is kept.', '操作未完成，请先刷新再重试；已保留输入'],
  'import': ['Import or update category', '导入或更新分类'],
  'incomplete': ['Some sources are not indexed. Results are incomplete.', '部分来源尚未完成索引，当前结果不完整'],
  'issue.invalid': ['Index incomplete: invalid or corrupt file', '索引未完成：文件无效或损坏'],
  'library': ['Library / files', '资料库 / 文件'],
  'noHits': ['No matching authorized sources.', '没有匹配且有权访问的来源'],
  'open': ['Verify citation', '验证引用'],
  'path': ['Relative file path', '项目内相对文件路径'],
  'query': ['Search keywords', '搜索关键词'],
  'remove': ['Remove from library', '移出资料库'],
  'removed': ['Registration removed; the original file is kept.', '已移出资料库，原文件仍保留'],
  'search': ['Search library and conversations', '搜索资料库与会话'],
  'sessions': ['Conversations (all accessible workspaces)', '会话（所有可访问项目）'],
  'sources': ['Registered sources', '已登记来源'],
  'title': ['Library and search', '资料库与搜索'],
  'workspace': ['Library workspace', '资料库所属项目'],
} as const
for (const language of ['en', 'zh'] as const) it(`library imports, searches and revalidates citations in ${language}`, async () => {
  const label = (key: keyof typeof labels) => labels[key][language === 'en' ? 0 : 1]
  const scaffold = await launchWebScaffold({
    replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true,
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))], extraInstallAnchors: [join(office, 'package.json')],
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: language === 'en' ? 'en-US' : 'zh-CN' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await writeFile(join(scaffold.workspaceCwd, 'delivery.md'), '# Plan\nCopper delivery is Friday.\n')
  await writeFile(join(scaffold.workspaceCwd, 'bad.json'), '{')
  await page.goto(scaffold.authenticatedUrl)
  try {
    await (language === 'en' ? connectFreshWorkspace : connectFreshWorkspaceZh)(page, scaffold.workspaceCwd, '')
  } catch (error) {
    await mkdir(evidence, { recursive: true })
    await page.screenshot({ path: join(evidence, `startup-${language}.png`) })
    await writeFile(join(evidence, `startup-${language}.txt`), JSON.stringify({ errors, aria: await page.locator('body').ariaSnapshot() }, null, 2))
    throw error
  }
  await page.getByRole('button', { name: label('title'), exact: true }).click()
  const region = page.getByRole('region', { name: label('title'), exact: true })
  const workspace = scaffold.ctx.workspaceRegistry.list().find(row => row.path === scaffold.workspaceCwd)!
  await region.getByLabel(label('workspace'), { exact: true }).selectOption(workspace.id)
  await region.getByText(label('empty'), { exact: true }).waitFor()
  await region.getByLabel(label('path'), { exact: true }).fill('delivery.md')
  await region.getByLabel(label('category'), { exact: true }).fill(language === 'en' ? 'Delivery planning with a deliberately long category' : '交付计划与需要换行展示的较长分类')
  await region.getByRole('button', { name: label('import'), exact: true }).click()
  await region.getByRole('heading', { name: 'delivery.md', exact: true }).waitFor()
  expect((await scaffold.ctx.library.list(workspace.id, new AbortController().signal))[0]?.state).toBe('indexed')
  await region.getByLabel(label('query'), { exact: true }).fill('Copper')
  await region.getByRole('button', { name: label('search'), exact: true }).click()
  await region.getByText('Copper delivery is Friday.', { exact: true }).waitFor()
  await region.getByRole('heading', { name: label('sessions'), exact: true }).waitFor()
  await region.getByRole('button', { name: label('open'), exact: true }).click()
  await region.getByText(/^[^:]+: [a-f\d]{64}$/u).waitFor()
  await compareOrRefreshGolden(join(expected, `${language}-search.expected.md`), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  await page.getByRole('button', { name: language === 'en' ? 'Collapse sidebar' : '收起侧边栏', exact: true }).click()
  for (const width of [1440, 620, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await region.getByRole('heading', { name: label('library'), exact: true }).scrollIntoViewIfNeeded()
      if (process.env.DSH_OFFICE_CAPTURE === '1') { await mkdir(evidence, { recursive: true }); await page.screenshot({ path: join(evidence, `library-${language}-${width}-${colorScheme}.png`) }) }
    }
  }
  if (process.env.DSH_OFFICE_CAPTURE === '1') {
    await region.getByText(/^[^:]+: [a-f\d]{64}$/u).scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(evidence, `citation-${language}-390.png`) })
  }
  await writeFile(join(scaffold.workspaceCwd, 'delivery.md'), '# Plan\nCopper delivery is Monday.\n')
  await region.getByRole('button', { name: label('open'), exact: true }).click()
  await region.getByText(label('citationFailed'), { exact: true }).waitFor()
  if (process.env.DSH_OFFICE_CAPTURE === '1') await page.screenshot({ path: join(evidence, `citation-${language}-stale.png`) })
  await region.getByRole('button', { name: label('close'), exact: true }).click()
  await region.getByRole('button', { name: label('search'), exact: true }).click()
  await region.getByText('Copper delivery is Monday.', { exact: true }).waitFor()
  expect(await region.getByText('Copper delivery is Friday.', { exact: true }).count()).toBe(0)
  await region.getByLabel(label('path'), { exact: true }).fill('bad.json')
  await region.getByRole('button', { name: label('import'), exact: true }).click()
  await region.getByText(label('issue.invalid'), { exact: false }).waitFor()
  await rm(join(scaffold.workspaceCwd, 'delivery.md'))
  await region.getByRole('button', { name: label('search'), exact: true }).click()
  await region.getByText(label('noHits'), { exact: true }).waitFor()
  await region.getByText(label('incomplete'), { exact: true }).waitFor()
  const source = region.getByRole('heading', { name: label('sources'), exact: true }).locator('..').locator('article').filter({ has: page.getByRole('heading', { name: 'bad.json', exact: true }) })
  await source.getByRole('button', { name: label('remove'), exact: true }).click()
  await source.getByText(label('confirm'), { exact: true }).waitFor()
  await source.getByRole('button', { name: label('remove'), exact: true }).last().click()
  await region.getByText(label('removed'), { exact: true }).waitFor()
  expect(await readFile(join(scaffold.workspaceCwd, 'bad.json'), 'utf8')).toBe('{')
  await region.getByLabel(label('path'), { exact: true }).fill('../forbidden.txt')
  await region.getByRole('button', { name: label('import'), exact: true }).click()
  await region.getByText(label('failed'), { exact: true }).waitFor()
  expect(await region.getByLabel(label('path'), { exact: true }).inputValue()).toBe('../forbidden.txt')
  expect(errors).toEqual([])
}, 180_000)

it.skipIf(!process.env.DSH_TEST_COLLAB_ENTRY)('opens the configured team sign-in page from the office library', async () => {
  const scaffold = await launchWebScaffold({
    replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), replayProvidersOnly: true,
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')],
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US' })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd, '')
  await page.getByRole('button', { name: 'Library and search', exact: true }).click()
  const link = page.getByRole('link', { name: 'Team and Agent collaboration', exact: true })
  await link.waitFor()
  const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()])
  await popup.locator('#login [name=key]').waitFor()
  expect(new URL(popup.url()).pathname).toBe('/library')
  expect(await popup.locator('#home').isVisible()).toBe(false)
}, 90000)
