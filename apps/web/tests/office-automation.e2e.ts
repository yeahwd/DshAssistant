/** Office automation templates, pinned resources and visible delivery failures through the real Web UI. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-office-experts'
import type { ScheduleRequirementProviderId } from '@deepseek-ai/dsh-schedule/client'
import { launchWebScaffold, watchConsole } from './scaffold.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const evidence = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s12', import.meta.url))
it.each(['en', 'zh'] as const)('creates and pauses an office template with pinned expert and connection in %s', async (language) => {
  const scaffold = await launchWebScaffold({ firstUse: true,
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')] })
  onTestFinished(() => scaffold.close())
  const expert = await scaffold.ctx.officeExperts.create({ name: 'Automation reviewer', instructions: 'Review local files.', files: true, shell: false, skills: [], connectors: [] })
  const preset = await scaffold.ctx.officeExperts.prepare(expert.id, expert.revision)
  let authorized = true
  const binding = { provider: 'acceptance' as ScheduleRequirementProviderId, reference: 'dedicated-account' }
  scaffold.ctx.on('schedule/requirements', async next => [...await next(), { ...binding, label: 'Test calendar account' }])
  scaffold.ctx.on('schedule/requirement', async (value, next) => {
    if (value.provider !== binding.provider) return next()
    if (!authorized) throw new Error('Test account authorization expired')
    return 'Calendar account: dedicated-account'
  })
  const browser = await chromium.launch(); onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, locale: language, timezoneId: 'Asia/Shanghai' })
  await page.addInitScript((language) => { localStorage.setItem('dsh.locale', language) }, language)
  const errors = watchConsole(page)
  const label = (en: string, zh: string): string => language === 'en' ? en : zh
  onTestFinished(async () => { if (process.env.DSH_S12_CAPTURE === '1') {
    await mkdir(evidence, { recursive: true }); await page.screenshot({ animations: 'disabled', path: join(evidence, `automation-${language}.png`) })
  } })
  await page.goto(scaffold.authenticatedUrl)
  await page.getByRole('button', { name: label('Automation tasks', '自动化任务'), exact: true }).click()
  const manager = page.getByTestId('task-manager-page')
  await manager.getByRole('button', { name: label('Choose a creation method', '选择创建方式'), exact: true }).click()
  await page.getByRole('menuitem', { name: label('Create manually', '手动创建'), exact: true }).click()
  const form = manager.getByRole('complementary', { name: label('Create manually', '手动创建'), exact: true })
  await form.getByRole('button', { name: new RegExp(`^${label('Template', '自动化模板')} `) }).click()
  const title = label('Daily workspace review', '每日工作区简报')
  await page.getByRole('menuitem', { name: title, exact: true }).click()
  await form.getByRole('button', { name: new RegExp(`^${label('Expert', '执行专家')} `) }).click()
  await page.getByRole('menuitem', { name: 'Automation reviewer · v1', exact: true }).click()
  await form.getByRole('checkbox', { name: 'Test calendar account', exact: true }).check()
  await form.getByRole('button', { name: label('Create', '创建'), exact: true }).click()
  const detail = manager.getByRole('complementary', { name: label('Task details', '任务详情'), exact: true })
  await detail.getByRole('heading', { name: title, exact: true }).waitFor()
  const task = (await scaffold.ctx.schedule.catalog()).find(item => item.title === title)
  if (task === undefined || task.target.kind === 'session') throw new Error('Template was not saved')
  expect(task.target.create).toMatchObject({ agentPreset: preset, cwd: scaffold.ctx.workspaceRegistry.list()[0]?.path })
  expect(task.requirements).toEqual([binding])
  expect(task.kind).toBe('rrule')
  await manager.getByRole('button', { name: label('All', '全部'), exact: true }).click()
  await detail.getByRole('button', { name: label('Pause', '暂停任务'), exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.schedule.catalog())[0]?.status).toBe('paused')
  await detail.getByRole('button', { name: label('Resume', '恢复任务'), exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.schedule.catalog())[0]?.status).toBe('active')
  authorized = false
  await detail.getByRole('button', { name: label('Automation task actions', '自动化任务操作'), exact: true }).click()
  await page.getByRole('menuitem', { name: label('Run now', '立即执行'), exact: true }).click()
  await expect.poll(async () => (await scaffold.ctx.schedule.catalog())[0]?.status).toBe('paused')
  await detail.getByText(label('The last delivery was not confirmed.', '上次投递未获确认'), { exact: false }).waitFor()
  if (task.target.kind !== 'new_once') throw new Error('Expected a reserved reusable Session')
  const targetId = task.target.sessionId
  expect(scaffold.ctx.agents.list().some(agent => agent.id === targetId)).toBe(false)
  expect(await scaffold.ctx.schedule.history({ id: task.id, limit: 10 })).toMatchObject({ records: [] })
  await page.reload()
  await page.getByRole('button', { name: label('Automation tasks', '自动化任务'), exact: true }).click()
  await manager.getByRole('button', { name: label('All', '全部'), exact: true }).click()
  await manager.getByRole('button', { name: title, exact: true }).click()
  await detail.getByText(label('The last delivery was not confirmed.', '上次投递未获确认'), { exact: false }).waitFor()
  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 1050 })
    if (width === 420) await page.locator('[data-sidebar-drawer][data-sidebar-collapsed="true"]:not([data-animating])').waitFor({ state: 'attached' })
    await expect.poll(async () => {
      const bounds = await detail.boundingBox()
      return bounds !== null && bounds.x >= 0 && bounds.x + bounds.width <= width
    }).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.body.toggleAttribute('data-ds-dark-theme', dark), dark)
      if (process.env.DSH_S12_CAPTURE === '1') {
        await page.screenshot({ animations: 'disabled', path: join(evidence, `automation-${language}-${width}-${dark ? 'dark' : 'light'}.png`) })
      }
    }
  }
  await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme') })
  await page.setViewportSize({ width: 1440, height: 1050 })
  expect(errors.pageErrors).toEqual([])
}, 90_000)
