/** Office team review through the Web composer, shared board and three real child Sessions. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
it('collects three attributed reviews and keeps the board readable after one failure and one interrupt', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'office-expert-team-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const replay = join(temp, 'responses.json')
  const text = (value: string) => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: value } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] })
  const review = (id: string) => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'office_expert_team', arguments: JSON.stringify({ brief: '17 existing and 25 expected. Count the total.' }) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ] })
  await writeFile(replay, JSON.stringify([text('Ready for review'), review('first-review'), text('First review finished'),
    review('second-review'), text('Partial review finished')]))
  const scaffold = await launchWebScaffold({
    agentPresets: { default: 'office' },
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')], replayOverride: replay, compareReplaySession: false,
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url)),
  })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 920 } })
  page.setDefaultTimeout(15000)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const input = page.locator('[data-composer-input]').first()
  const send = async (line: string) => { await writeComposerDraft(page, input, line); await input.press('Enter') }
  const first = scaffold.whenTurnSettled()
  await send('Start office review')
  const root = scaffold.ctx.agents.get(await first)
  if (!root) throw new Error('Office root missing')
  expect(root.session.header.agentPreset).toBe('office')
  await page.getByText('Ready for review', { exact: true }).waitFor()
  await page.getByRole('button', { name: /^Select model/u }).click()
  await page.getByRole('switch', { name: 'Enable agent teamwork' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(() => scaffold.ctx.agentTeams.isEnabled(root)).toBe(true)
  const panel = page.locator('[data-subagent-panel]')
  const toggle = page.locator('[data-subagent-action]').getByRole('button', { name: /subagents?$/u })
  expect(await toggle.count()).toBe(0)
  const capture = async (state: string) => {
    if (process.env.DSH_S21_CAPTURE_DIR) await page.screenshot({ path: join(process.env.DSH_S21_CAPTURE_DIR, state + '.png') })
  }
  await capture('empty')
  let partial = false
  let editorHeld = false
  const resume = Promise.withResolvers<undefined>()
  onTestFinished(() => { resume.resolve(undefined) })
  let canaryRuns = 0
  const unregister = scaffold.ctx.tools.register({ name: 'office_test_canary', description: 'Record a harmless fixture call.',
    parameters: { type: 'object', properties: {} }, output: { schema: { type: 'boolean' }, render: () => [{ type: 'text', text: 'ok' }] },
    async execute() { canaryRuns++; return true } })
  onTestFinished(() => { unregister() })
  const probe = (agent: typeof root) => executeToolFixture(scaffold.ctx, { agent, name: 'office_test_canary',
    arguments: {}, signal: AbortSignal.timeout(3000), callId: ToolCallId('scope-check') })
  expect((await probe(root)).isError).toBe(false)
  let denied = 0
  onTestFailed(async () => {
    resume.resolve(undefined)
    if (process.env.DSH_S21_CAPTURE_DIR) await writeFile(join(process.env.DSH_S21_CAPTURE_DIR, 'ui-diagnostic.txt'), JSON.stringify({
      board: scaffold.ctx.agentTeams.listTasks(root), denied, editorHeld, body: await page.locator('body').innerText(),
      tools: root.session.snapshotEvents().filter(event => event.type === 'tool/result').map(event => event.data.message.content),
    }))
  })
  const clean = scaffold.ctx.on('llm/stream', async function* (options, next) {
    const child = options.sessionId && scaffold.ctx.agents.get(options.sessionId)
    if (!child || child.session.header.parentSession !== root.id) { yield* next(); return }
    const role = scaffold.ctx.subagents.namesOf(child).self
    const result = await probe(child)
    if (!result.isError) throw new Error('Child accessed the task board')
    denied++
    if (partial && role.startsWith('reviewer-')) throw new Error('Review provider unavailable')
    if (partial && role.startsWith('editor-')) {
      editorHeld = true
      await resume.promise
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Total 42' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, { prepend: true })
  onTestFinished(() => { clean() })
  await send('Review the stock brief')
  await page.getByText('First review finished', { exact: true }).waitFor()
  const board = () => scaffold.ctx.agentTeams.listTasks(root)
  expect(board().map(row => row.status)).toEqual(['completed', 'completed', 'completed'])
  const result = root.session.snapshotEvents().find(e => e.type === 'tool/result' && JSON.stringify(e.data).includes('first-review'))
  expect(JSON.stringify(result)).toContain('findings')
  const raw = result?.type === 'tool/result' && result.data.message.content.find(block => block.type === 'text')
  if (!raw || raw.type !== 'text') throw new Error('Missing team result')
  expect(JSON.parse(raw.text)).toMatchObject({ findings: [{ text: 'Total 42', roles: ['analyst', 'reviewer', 'editor'] }] })
  await toggle.click()
  await panel.getByText('editor · completed', { exact: true }).waitFor()
  await capture('completed')
  await toggle.click()
  partial = true
  await send('Review the second stock brief')
  await expect.poll(() => denied, { timeout: 12000 }).toBe(6)
  await expect.poll(() => editorHeld, { timeout: 4000 }).toBe(true)
  await expect.poll(() => board().find(row=>row.subject === 'editor' && row.status === 'in_progress')?.ownerId).toBeTruthy()
  await toggle.click()
  await capture('running')
  const editor = board().find(row => row.subject === 'editor')?.ownerId
  if (!editor) throw new Error('Missing active editor')
  scaffold.ctx.subagents.interrupt(editor, { kind: 'user' })
  resume.resolve(undefined)
  await expect.poll(() => board().map(row => row.subject)).toContain('editor · cancelled')
  await panel.getByText('reviewer · failed', { exact: true }).waitFor()
  await capture('partial')
  await root.whenIdle()
  expect(board().map(({ subject, status }) => [subject, status])).toEqual([
    ['analyst · completed', 'completed'], ['reviewer · completed', 'completed'], ['editor · completed', 'completed'],
    ['analyst · completed', 'completed'], ['reviewer · failed', 'pending'], ['editor · cancelled', 'pending'],
  ])
  expect(board().map(row => row.subject)).toMatchSnapshot()
  expect(denied).toBe(6)
  expect(canaryRuns).toBe(1)
}, 90000)
