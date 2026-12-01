/** Optional office UI over the shipped Web composition; borrowed durable history stays read-only. */
import { readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connectFreshWorkspace, connectFreshWorkspaceZh } from './support.ts'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, webSnapshotMode, type WebScaffold } from './scaffold.ts'

const OFFICE = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const EVIDENCE = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s03', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/office-home/home.expected.md', import.meta.url))
const SEED = fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url))

async function waitForLayout(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.getAnimations().every(animation =>
    animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
  ))).toBe(true)
}

// Catalog-only home scenarios stage drafts without consuming recorded model calls.
describe('web e2e: office home', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    scaffold = await launchWebScaffold({
      extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
      extraInstallAnchors: [join(OFFICE, 'package.json')],
      replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)),
      replayProvidersOnly: true,
    })
    browser = await chromium.launch()
    page = await browser.newPage({ locale: 'en-US', viewport: { width: 1470, height: 836 }, colorScheme: 'light' })
    await page.goto(scaffold.authenticatedUrl)
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
  })
  afterAll(async () => { await browser?.close(); await scaffold?.close() })

  it('keeps templates editable, preserves the draft through navigation, and wraps at narrow widths', async () => {
    await page.getByRole('heading', { name: 'What can we work on together?' }).waitFor()
    const doc = page.getByRole('button', { name: 'Create a document', exact: true })
    await expect.poll(() => doc.isEnabled(), { timeout: 15_000 }).toBe(true)
    await compareOrRefreshGolden(EXPECTED, await captureStableAria(page, '[data-office-home]', scaffold.workspaceCwd), webSnapshotMode())
    await doc.click()
    // Catalog-only replay exposes a selectable model without consuming any recorded call.
    await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toContain('[topic]')
    await page.getByRole('button', { name: 'Research a topic', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toContain('[scope]')
    for (const [name, text] of [['Design a cover', '[style]'], ['Draft a voiceover', 'review the script'], ['Plan a short video', 'six-second video']] as const) {
      await page.getByRole('button', { name, exact: true }).click()
      await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toContain(text)
    }
    const draft = await page.locator('[data-composer-input]').first().textContent()
    expect(draft).toContain('draft a document')
    expect(scaffold.ctx.agents.list().flatMap(agent => agent.session.snapshotEvents()).some(event => event.type === 'user/message')).toBe(false)
    await page.getByRole('button', { name: 'Open right sidebar', exact: true }).click()
    await page.getByRole('button', { name: 'Collapse right sidebar', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Templates and recent work', exact: true }).click()
    await page.getByRole('button', { name: 'Back to task', exact: true }).click()
    expect(await page.getByRole('button', { name: 'Templates and recent work', exact: true }).isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Collapse right sidebar', exact: true }).isVisible()).toBe(true)
    await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toBe(draft)
    await expect.poll(() => page.locator('[data-composer-input]').first().evaluate(element => element === document.activeElement)).toBe(true)
    await page.getByRole('button', { name: 'Collapse right sidebar', exact: true }).click()
    await page.context().setOffline(true)
    await page.getByRole('alert').filter({ hasText: 'Your work is unavailable' }).waitFor()
    expect(await doc.isEnabled()).toBe(false)
    const retry = page.getByRole('button', { name: 'Reconnect', exact: true })
    await retry.click()
    await page.context().setOffline(false)
    await expect.poll(() => doc.isEnabled(), { timeout: 15_000 }).toBe(true)
    await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toBe(draft)
    for (const width of [1470, 769, 767, 390]) {
      await page.setViewportSize({ width, height: 836 })
      await waitForLayout(page)
      await doc.scrollIntoViewIfNeeded()
      expect(await doc.isVisible()).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    }
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.getByRole('button', { name: 'Plan a recurring task', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toContain('do not create a schedule')
    expect(scaffold.ctx.agents.list().every(agent => agent.status === 'idle')).toBe(true)
    await page.setViewportSize({ width: 390, height: 480 })
    await waitForLayout(page)
    const scroll = page.locator('[data-conversation-scroll]').first()
    await scroll.evaluate((element) => { element.scrollTop = 0 })
    const headingBox = await page.getByRole('heading', { level: 1 }).boundingBox()
    const scrollBox = await scroll.boundingBox()
    expect(headingBox!.y).toBeGreaterThanOrEqual(scrollBox!.y)
    await page.getByRole('button', { name: 'Plan a recurring task', exact: true }).scrollIntoViewIfNeeded()
    await page.setViewportSize({ width: 390, height: 836 })
    await waitForLayout(page)
    // Screenshots are opt-in evidence artifacts; CI keeps the owner-local aria golden read-only.
    if (process.env.DSH_OFFICE_CAPTURE === '1') {
      await mkdir(EVIDENCE, { recursive: true })
      await page.screenshot({ path: join(EVIDENCE, 'office-narrow-dark.png') })
      await page.emulateMedia({ colorScheme: 'light' })
      await page.setViewportSize({ width: 1470, height: 836 })
      await waitForLayout(page)
      await page.screenshot({ path: join(EVIDENCE, 'office-desktop-light.png') })
    }
  })

  it('opens borrowed office history from recent work using mouse and keyboard', async () => {
    await page.setViewportSize({ width: 1470, height: 836 })
    await seedSession(scaffold, await readFile(SEED, 'utf8'), 'office-home-history')
    await page.reload()
    const recent = page.locator('[data-office-home]').getByRole('listitem').first().getByRole('button')
    await recent.waitFor({ timeout: 15_000 })
    await recent.click()
    await page.getByText('S02-OFFICE-DONE', { exact: true }).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Templates and recent work', exact: true }).click()
    await page.locator('[data-office-home]').getByRole('listitem').first().getByRole('button').focus()
    await page.keyboard.press('Enter')
    await page.getByText('S02-OFFICE-DONE', { exact: true }).waitFor({ timeout: 15_000 })
  })

  it('renders Chinese copy in light and dark themes at desktop and narrow widths', async () => {
    const chinese = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1470, height: 836 }, colorScheme: 'dark' })
    try {
      await chinese.goto(scaffold.authenticatedUrl)
      await connectFreshWorkspaceZh(chinese, scaffold.workspaceCwd, 'zh-workspace')
      await chinese.locator('[role="dialog"]').waitFor({ state: 'detached' })
      await expect.poll(() => chinese.getByRole('button', { name: '创作文档', exact: true }).isEnabled()).toBe(true)
      await waitForLayout(chinese)
      await chinese.getByRole('heading', { name: '今天，一起完成什么工作？' }).waitFor()
      if (process.env.DSH_OFFICE_CAPTURE === '1') await chinese.screenshot({ path: join(EVIDENCE, 'office-desktop-dark-zh.png') })
      await chinese.setViewportSize({ width: 390, height: 740 })
      await chinese.emulateMedia({ colorScheme: 'light' })
      await chinese.getByRole('button', { name: '创作文档', exact: true }).click()
      await expect.poll(() => chinese.locator('[data-composer-input]').first().textContent()).toContain('[目标读者]')
      await waitForLayout(chinese)
      expect(await chinese.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      if (process.env.DSH_OFFICE_CAPTURE === '1') await chinese.screenshot({ path: join(EVIDENCE, 'office-narrow-light-zh.png') })
    } finally { await chinese.close() }
  })
})


describe('web e2e: office task navigation states', () => {
  it.each(['running', 'failed', 'completed'] as const)('keeps task identity and editable templates while %s', async (state) => {
    const temporary = await mkdtemp(join(tmpdir(), 'dsh-office-state-'))
    let host: WebScaffold | undefined
    let browser: Browser | undefined
    try {
      const marker = join(temporary, 'ready')
      const override = join(temporary, 'replay.override.json')
      await writeFile(override, JSON.stringify({ patches: state === 'completed' ? [] : [{ at: 0, entry: state === 'running'
        ? { kind: 'hang', readyFile: marker }
        : { kind: 'throw', chunks: [], message: 'Office acceptance provider unavailable', code: 'AUTH' } }] }))
      host = await launchWebScaffold({
        extraOverlayPath: [join(OFFICE, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
        extraInstallAnchors: [join(OFFICE, 'package.json')],
        replayFixture: fileURLToPath(new URL('../../../snapshots/web/live-interactions/session.v3.jsonl', import.meta.url)),
        replayOverride: override,
        compareReplaySession: false,
      })
      browser = await chromium.launch()
      const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1470, height: 836 } })
      await page.goto(host.authenticatedUrl)
      await connectFreshWorkspace(page, host.workspaceCwd)
      await writeFile(join(host.workspaceCwd, 'retained.txt'), 'Office user file\n')
      await page.getByRole('button', { name: 'Create a document', exact: true }).click()
      const composer = page.locator('[data-composer-input]').first()
      await expect.poll(() => composer.textContent()).toContain('[topic]')
      const settled = host.whenTurnSettled(30_000)
      await composer.fill('Describe a simple office task.')
      await composer.press('Enter')
      if (state === 'running') await expect.poll(() => existsSync(marker), { timeout: 15_000 }).toBe(true)
      else await settled
      const agent = host.ctx.agents.list().find(candidate => candidate.session.snapshotEvents().some(event => event.type === 'user/message'))!
      if (state === 'failed') await page.getByRole('status').filter({ hasText: 'This turn failed' }).waitFor()
      if (state === 'completed') expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1)?.data.reason.kind).toBe('completed')
      await page.getByRole('button', { name: 'Templates and recent work', exact: true }).click()
      const task = page.locator('[data-office-home]').getByRole('listitem').first().getByRole('button')
      await expect.poll(() => task.textContent()).toContain({ running: 'Running', failed: 'Failed', completed: 'Completed' }[state])
      const userInputs = agent.session.snapshotEvents().filter(event => event.type === 'user/message').length
      await page.getByRole('button', { name: 'Research a topic', exact: true }).click()
      await expect.poll(() => composer.textContent()).toContain('[scope]')
      expect(agent.session.snapshotEvents().filter(event => event.type === 'user/message')).toHaveLength(userInputs)
      const draftId = await page.locator('[data-conversation-session]').first().getAttribute('data-conversation-session')
      const draftAgent = host.ctx.agents.list().find(candidate => candidate.id === draftId)!
      expect(draftAgent.session.snapshotEvents().some(event => event.type === 'user/message')).toBe(false)
      await page.locator('[data-office-home]').getByRole('listitem').first().getByRole('button').click()
      await expect.poll(() => page.locator('[data-conversation-session]').first().getAttribute('data-conversation-session')).toBe(agent.id)
      if (state === 'running') {
        expect(agent.status).toBe('running')
        await page.getByRole('button', { name: 'Stop generating', exact: true }).click()
        await settled
      } else if (state === 'failed') await page.getByRole('status').filter({ hasText: 'This turn failed' }).waitFor()
      else expect(agent.status).toBe('idle')
      const ending = state === 'running' ? 'Stopped' : state === 'failed' ? 'Failed' : 'Completed'
      await page.getByRole('button', { name: 'Templates and recent work', exact: true }).click()
      await expect.poll(() => task.textContent()).toContain(ending)
      await compareOrRefreshGolden(fileURLToPath(new URL(`./expected/office-home/${state}.expected.md`, import.meta.url)),
        await captureStableAria(page, '[data-office-home]', host.workspaceCwd), webSnapshotMode())
      await page.reload()
      await page.getByRole('button', { name: 'Templates and recent work', exact: true }).click()
      await expect.poll(() => task.textContent()).toContain(ending)
      if (process.env.DSH_OFFICE_TASK_CAPTURE === '1') {
        const evidence = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s04', import.meta.url))
        await mkdir(evidence, { recursive: true })
        await page.screenshot({ path: join(evidence, `${state}-desktop-light.png`) })
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.screenshot({ path: join(evidence, `${state}-desktop-dark.png`) })
        await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
        await page.setViewportSize({ width: 390, height: 836 })
        await page.locator('[data-shell-leading]').getByRole('button', { name: 'Open sidebar', exact: true }).waitFor()
        await waitForLayout(page)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        await page.screenshot({ path: join(evidence, `${state}-narrow-dark.png`) })
        await page.setViewportSize({ width: 1470, height: 836 })
        await page.getByRole('button', { name: 'Open sidebar', exact: true }).first().click()
        await page.emulateMedia({ colorScheme: 'light' })
      }
      if (state === 'completed') {
        await task.click()
        let row = page.locator('[role="treeitem"][aria-selected="true"]').first()
        await row.hover()
        await row.getByRole('button', { name: /^Session actions for / }).click()
        await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
        const rename = page.getByRole('dialog', { name: 'Rename session' })
        await rename.getByLabel('Session name').fill('Office renamed task')
        await rename.getByRole('button', { name: 'Rename', exact: true }).click()
        row = page.getByRole('treeitem').filter({ has: page.getByText('Office renamed task', { exact: true }) })
        await row.waitFor()
        await row.hover()
        await row.getByRole('button', { name: 'Pin session', exact: true }).click()
        await expect.poll(() => host!.ctx.workspaceRegistry.pinnedSessionIds.includes(agent.id)).toBe(true)
        await page.getByRole('button', { name: 'Search sessions', exact: true }).click()
        await page.getByPlaceholder('Search session names').fill('Office renamed')
        await expect.poll(() => page.getByText('Office renamed task', { exact: true }).count()).toBeGreaterThan(0)
        await page.getByPlaceholder('Search session names').press('Escape')
        await page.getByRole('button', { name: 'View options', exact: true }).click()
        await page.getByRole('menuitem', { name: 'In one list', exact: true }).click()
        await row.waitFor()
        await page.getByRole('button', { name: 'View options', exact: true }).click()
        await page.getByRole('menuitem', { name: 'WorkSpace', exact: true }).click()
        await row.hover()
        await row.getByRole('button', { name: /^Session actions for / }).click()
        await page.getByRole('menuitem', { name: 'Archive session', exact: true }).click()
        await expect.poll(() => host!.ctx.workspaceRegistry.archivedSessionIds.includes(agent.id)).toBe(true)
        expect(host.ctx.workspaceRegistry.pinnedSessionIds.includes(agent.id)).toBe(false)
        await page.getByRole('button', { name: 'View options', exact: true }).click()
        await page.getByRole('menuitem', { name: 'All conversations (show archived)', exact: true }).click()
        await row.hover()
        await row.getByRole('button', { name: /^Session actions for / }).click()
        await page.getByRole('menuitem', { name: 'Unarchive session', exact: true }).click()
        await expect.poll(() => host!.ctx.workspaceRegistry.archivedSessionIds.includes(agent.id)).toBe(false)
        const project = host.ctx.workspaceRegistry.list().find(workspace => workspace.sessionIds.includes(agent.id))!
        const projectRow = page.getByRole('treeitem').filter({ has: page.getByText(project.title, { exact: true }) })
        await projectRow.hover()
        await projectRow.getByRole('button', { name: `Workspace actions for ${project.title}`, exact: true }).click()
        await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
        const projectRename = page.getByRole('dialog', { name: 'Rename workspace' })
        await projectRename.getByRole('textbox').fill('Office renamed project')
        await projectRename.getByRole('button', { name: 'Rename', exact: true }).click()
        await expect.poll(() => project.title).toBe('Office renamed project')
        const renamedRow = page.getByRole('treeitem').filter({ has: page.getByText('Office renamed project', { exact: true }) })
        await renamedRow.hover()
        await renamedRow.getByRole('button', { name: 'Workspace actions for Office renamed project', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Delete workspace', exact: true }).click()
        const remove = page.getByRole('dialog', { name: 'Delete workspace' })
        expect(await remove.textContent()).toContain('folder and session logs will be kept')
        await remove.getByRole('button', { name: 'Delete workspace', exact: true }).click()
        await expect.poll(() => host!.ctx.workspaceRegistry.get(project.id)).toBeUndefined()
        expect(await readFile(join(host.workspaceCwd, 'retained.txt'), 'utf8')).toBe('Office user file\n')
        expect(await host.ctx.sessionPersistence.stat(agent.id)).toBeDefined()
        const ungrouped = page.getByRole('treeitem').filter({ has: page.getByText('Ungrouped', { exact: true }) })
        await ungrouped.waitFor()
        if (await ungrouped.getAttribute('aria-expanded') !== 'true') await ungrouped.click()
        await row.waitFor()
      }
    } finally {
      if (host) {
        const agents = host.ctx.agents.list()
        for (const agent of agents) agent.cancel({ kind: 'user' })
        await Promise.all(agents.map(agent => agent.whenIdle()))
      }
      try { await browser?.close() } finally {
        try { await host?.close() } finally { await rm(temporary, { recursive: true, force: true }) }
      }
    }
  })
})
