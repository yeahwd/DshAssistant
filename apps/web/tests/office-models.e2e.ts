/** Office model setup and recorded checks through the real Web composition; inference is a deterministic fixture. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { openSettings } from './support.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/office-models', import.meta.url))
const EVIDENCE = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s06', import.meta.url))

class CheckAdapter extends LlmAdapter {
  override async listModels() {
    return ['valid', 'missing', 'rejected', 'expired'].map(id => ({ provider: 'office-check', id, name: id }))
  }
  override async resolveModel(provider: string, id: string) {
    return { provider, id, name: id, inputModalities: ['text'] as const, context: { contextWindow: 8192 } }
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const failures: Record<string, string> = { missing: 'MISSING_CREDENTIAL', rejected: 'AUTH', expired: 'ACCOUNT_TOKEN_INVALID' }
    const code = failures[options.model]
    if (code !== undefined) { yield { type: 'finish', reason: { kind: 'error', failure: { code, message: 'fixture-only diagnostic' } } }; return }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'MODEL-CONNECTION-OK' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('creates recorded checks, distinguishes credential recovery, and restores the selected model after reload', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(OFFICE, 'package.json')],
  })
  onTestFinished(() => scaffold.close())
  const unregister = scaffold.ctx.llm.registerAdapter(['office-check'], new CheckAdapter())
  onTestFinished(unregister)
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' })
  await page.goto(scaffold.authenticatedUrl)
  const openModels = async () => {
    await openSettings(page, 'en')
    await page.getByRole('dialog').getByRole('button', { name: 'Models', exact: true }).click()
    await page.getByRole('heading', { name: 'Verify a model', exact: true }).waitFor()
    await page.getByLabel('Model to verify', { exact: true }).waitFor()
  }
  await openModels()
  await page.getByLabel('Model to verify', { exact: true }).selectOption(JSON.stringify(['office-check', 'valid']))
  const section = page.getByRole('region', { name: 'Verify a model' })
  await section.scrollIntoViewIfNeeded()
  expect(await section.textContent()).toContain('Images: unsupported')
  expect(await section.textContent()).toContain('8192 tokens')
  expect(await section.textContent()).toContain('Tools: unverified')
  await compareOrRefreshGolden(join(EXPECTED, 'setup.expected.md'), await captureStableAria(page, 'section[aria-labelledby]', scaffold.workspaceCwd), webSnapshotMode())
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await section.scrollIntoViewIfNeeded()
    expect(await section.getByRole('button', { name: 'Create model test task' }).isVisible()).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      if (process.env.DSH_OFFICE_CAPTURE === '1') {
        await mkdir(EVIDENCE, { recursive: true })
        await page.screenshot({ path: join(EVIDENCE, `models-${width}-${colorScheme}.png`) })
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: 'Create model test task', exact: true }).click()
  await page.getByText('MODEL-CONNECTION-OK', { exact: true }).waitFor()
  const live = scaffold.ctx.agents.list().find(agent => agent.model.current()?.provider === 'office-check')!
  expect(live.session.snapshotEvents().some(event => event.type === 'user/message')).toBe(true)
  expect(live.model.current()).toMatchObject({ provider: 'office-check', model: 'valid' })
  await compareOrRefreshGolden(join(EXPECTED, 'completed.expected.md'), await captureStableAria(page, '[data-conversation-scroll]', scaffold.workspaceCwd), webSnapshotMode())
  await page.reload()
  await page.getByText('MODEL-CONNECTION-OK', { exact: true }).waitFor()
  expect(await page.locator('[data-composer-input]').count()).toBeGreaterThan(0)
  for (const [model, message] of [
    ['missing', 'API key missing. Add it in Settings > Models and retry.'],
    ['rejected', 'API key rejected. Update it in Settings > Models and retry.'],
    ['expired', 'Account authorization expired or was revoked. Sign in again and retry.'],
  ] as const) {
    await openModels()
    await page.getByLabel('Model to verify', { exact: true }).selectOption(JSON.stringify(['office-check', model]))
    await page.getByRole('button', { name: 'Create model test task', exact: true }).click()
    await page.getByText(message, { exact: true }).waitFor()
    expect(await page.textContent('body')).not.toContain('fixture-only diagnostic')
    await compareOrRefreshGolden(join(EXPECTED, `${model}.expected.md`), await captureStableAria(page, '[data-conversation-scroll]', scaffold.workspaceCwd), webSnapshotMode())
  }
  const chinese = await browser.newPage({ viewport: { width: 390, height: 1000 }, locale: 'zh-CN', colorScheme: 'light' })
  await chinese.goto(scaffold.authenticatedUrl)
  await openSettings(chinese, 'zh')
  await chinese.getByRole('dialog').getByRole('button', { name: '模型', exact: true }).click()
  await chinese.getByLabel('待验证模型', { exact: true }).selectOption(JSON.stringify(['office-check', 'valid']))
  const chineseSection = chinese.getByRole('region', { name: '验证模型连接' })
  await chineseSection.scrollIntoViewIfNeeded()
  expect(await chineseSection.textContent()).toContain('图像：不支持')
  expect(await chineseSection.textContent()).toContain('工具：尚未验证')
  expect(await chinese.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  if (process.env.DSH_OFFICE_CAPTURE === '1') await chinese.screenshot({ path: join(EVIDENCE, 'models-390-light-zh.png') })
  await chinese.getByRole('button', { name: '创建模型测试任务', exact: true }).click()
  await chinese.getByText('MODEL-CONNECTION-OK', { exact: true }).waitFor()
  await chinese.getByText('验证模型连接：请回复 MODEL-CONNECTION-OK，不调用工具，不修改文件。', { exact: true }).waitFor()
})
