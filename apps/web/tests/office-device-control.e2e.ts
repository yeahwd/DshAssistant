/** Exercise office approval and manual takeover against an isolated Chromium form. */
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFailed, onTestFinished, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
it.skipIf(!process.env.DSH_BROWSER_EXECUTABLE)('requires the owner to confirm browser input and pauses before a sensitive submission', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'office-device-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  let logins = 0, submits = 0, draft = ''
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url === '/login' && req.method === 'POST') {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk: string) => { body += chunk })
      req.on('end', () => {
        if (body !== 'user=sample') { res.writeHead(403).end(); return }
        logins++
        res.setHeader('set-cookie', 'fixture=yes; HttpOnly; SameSite=Strict')
        res.writeHead(303, { location: '/draft' }).end()
      })
    } else if (req.url === '/draft' && req.headers.cookie === 'fixture=yes') {
      res.end('<title>Draft</title><table><tr><th>Quota</th><td>42</td></tr></table><form action="/submit" method="post"><label>Draft<input autofocus oninput="fetch(\'/seen/\'+encodeURIComponent(this.value))"></label><button>Submit draft</button></form>')
    } else if (req.url?.startsWith('/seen/')) { draft = decodeURIComponent(req.url.slice(6)); res.end() }
    else if (req.url === '/submit') { submits++; res.end('Submitted') }
    else res.end('<title>Fixture login</title><form method="post" action="/login"><input name="user" value="sample"><button autofocus>Log in</button></form>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close((error) =>{  if (error) reject(error); else resolve() }))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  vi.stubEnv('DSH_OFFICE_BROWSER', '1')
  vi.stubEnv('DSH_OFFICE_CHROMIUM', process.env.DSH_BROWSER_EXECUTABLE)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const tool = (name: string, args: object, id: string): ReplayEntry => ({ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId(id), name: 'mcp__playwright-mcp__' + name, arguments: JSON.stringify(args) } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ] })
  const finish = { kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'text' }, { type: 'block-end', index: 0, block: { type: 'text', text: 'Draft review finished' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ] }
  const responses = join(temp, 'responses.json')
  await writeFile(responses, JSON.stringify([
    finish, tool('browser_navigate', { url: 'http://127.0.0.1:' + String(address.port) + '/' }, 'open'),
    tool('browser_press_key', { key: 'Enter' }, 'login'), tool('browser_snapshot', {}, 'read-table'),
    tool('browser_press_key', { key: 'D' }, 'type-draft'), tool('browser_press_key', { key: 'Enter' }, 'submit'), finish,
    tool('browser_press_key', { key: 'Enter' }, 'cancel-pending'), finish, tool('browser_snapshot', {}, 'reopen-draft'), finish,
  ]))
  const scaffold = await launchWebScaffold({ extraOverlayPath: [join(office, 'cordis.patch.yml'),
    fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))], extraInstallAnchors: [join(office, 'package.json')],
  replayFixture: fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url)),
  compareReplaySession: false, replayOverride: responses })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(16000)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const input = page.locator('[data-composer-input]').first()
  const send = async (line: string) => {
    await writeComposerDraft(page, input, line)
    await input.press('Enter')
  }
  const capture = async (name: string) => {
    if (process.env.DSH_S20_CAPTURE_DIR) await page.screenshot({ path: join(process.env.DSH_S20_CAPTURE_DIR, name + '.png') })
  }
  onTestFailed(async () => { if (process.env.DSH_S20_CAPTURE_DIR) await writeFile(join(process.env.DSH_S20_CAPTURE_DIR, 'failed-ui.txt'), await page.locator('body').innerText()) })
  const ready = scaffold.whenTurnSettled()
  await send('Start this office task')
  await ready
  await send('/device-control status')
  await page.getByText(/Control: ready.*Browser: playwright-mcp/s).first().waitFor()
  await capture('ready')
  const settled = scaffold.whenTurnSettled()
  await send('Read the test quota and prepare the draft')
  const panel = page.locator('[data-approval-key]')
  const allow = panel.getByRole('button', { name: 'Allow once' })
  await allow.click()
  await allow.click()
  await expect.poll(() => logins).toBe(1)
  await allow.click()
  await expect.poll(() => draft.toUpperCase()).toBe('D')
  await panel.getByRole('button', { name: 'Reject' }).waitFor()
  expect(submits).toBe(0)
  await capture('pending')
  await panel.getByRole('button', { name: 'Reject' }).click()
  const agent = scaffold.ctx.agents.get(await settled)
  if (!agent) throw new Error('Missing office task')
  const events = agent.session.snapshotEvents()
  expect(JSON.stringify(events)).toContain('Quota')
  expect(JSON.stringify(events)).toContain('42')
  expect(events.flatMap(e => e.type === 'approval/decided' ? [e.data.outcome] : [])).toMatchSnapshot()
  await send('/device-control status')
  await page.getByText(/Control: paused.*Browser: playwright-mcp/s).first().waitFor()
  await capture('paused')
  await send('/device-control resume')
  await expect.poll(() => agent.session.snapshotEvents().filter(e => e.type === 'command/done').length).toBeGreaterThanOrEqual(3)
  const pendingTurn = scaffold.whenTurnSettled()
  await send('Wait for confirmation before attempting the test submission')
  await panel.getByRole('button', { name: 'Allow once' }).waitFor()
  const control = (verb: string) => scaffold.ctx.commands.execute(agent, '/device-control ' + verb, [], new AbortController().signal)
  const paused = await control('pause')
  expect(paused?.result.text).toContain('Control: paused')
  await pendingTurn
  const lastDecision = agent.session.snapshotEvents().flatMap(e => e.type === 'approval/decided' ? [e.data.outcome] : []).at(-1)
  expect(lastDecision).toBe('cancelled')
  expect(submits).toBe(0)
  await control('resume')
  const recoveredTurn = scaffold.whenTurnSettled()
  await send('Inspect the retained draft')
  await recoveredTurn
  const recovered = agent.session.snapshotEvents().find(e => e.type === 'tool/result' && JSON.stringify(e.data).includes('reopen-draft'))
  expect(JSON.stringify(recovered)).toContain('Quota')
  await page.context().setOffline(true)
  await page.reload({ waitUntil: 'commit', timeout: 3500 }).catch(() => { /* The offline page can fail to load. */ })
  await page.context().setOffline(false)
  await page.goto(scaffold.authenticatedUrl)
  await page.locator('[data-composer-input]').first().waitFor()
  expect((await scaffold.ctx.commands.execute(agent, '/device-control status', [], new AbortController().signal))?.result.text).toContain('Control: ready')
  expect(submits).toBe(0)
  if (process.env.DSH_S20_CAPTURE_DIR) await writeFile(join(process.env.DSH_S20_CAPTURE_DIR, 'form.json'),
    JSON.stringify({ logins, table: 'Quota 42', draft, submits, webReconnected: true, cancelledPendingDecision: lastDecision, postResumeRead: true, decisions: events.flatMap(e => e.type === 'approval/decided' ? [e.data.outcome] : []) }, null, 2) + '\n')
}, 120000)

it('holds the desktop through cancellation and releases it after active input settles', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'office-control-owners-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const scaffold = await launchWebScaffold({ extraOverlayPath: [join(office, 'cordis.patch.yml')],
    extraInstallAnchors: [join(office, 'package.json')], replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)),
    replayProvidersOnly: true, compareReplaySession: false })
  onTestFinished(() => scaffold.close())
  const ctx = scaffold.ctx, signal = new AbortController().signal
  vi.stubEnv('TMPDIR', temp)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const a = await ctx.agents.create({ sessionId: SessionId('device-owner') })
  const b = await ctx.agents.create({ sessionId: SessionId('device-contender') })
  let calls = 0
  const pending = Promise.withResolvers<true>(), started = Promise.withResolvers<AbortSignal>()
  const release = ctx.tools.register({ name: 'cua', description: 'Disposable native adapter', parameters: { type: 'object' },
    output: { schema: {}, render: () => [] },
    async execute(_, exec) {
      calls++
      if (calls === 1) { started.resolve(exec.signal); await pending.promise }
      if (calls === 3) throw new Error('Fixture window disappeared')
      return true
    } })
  onTestFinished(async () => { pending.resolve(true); release() })
  const probe = (owner: typeof a) => executeToolFixture(ctx, { agent: owner.agent, name: 'cua',
    arguments: { method: 'getState', params: { appHandle: 'fixture' } }, callId: ToolCallId('inspect'), signal })
  const command = async (verb: string) => (await ctx.commands.execute(b.agent, '/device-control ' + verb, [], signal))?.result
  expect((await command('permissions'))?.text).toContain('no active native provider')
  const lock = join(temp, 'dsh-office-desktop.lock')
  await writeFile(lock, String(process.pid) + '\n', { flag: 'wx' })
  expect((await probe(b)).isError).toBe(true)
  expect(calls).toBe(0)
  await rm(lock)
  const first = probe(a)
  const firstSignal = await started.promise
  expect((await probe(b)).isError).toBe(true)
  expect(calls).toBe(1)
  let drained = false
  const takeover = command('pause').then((result) => { drained = true; return result })
  await expect.poll(() => firstSignal.aborted).toBe(true)
  expect(drained).toBe(false)
  expect((await probe(b)).isError).toBe(true)
  pending.resolve(true)
  expect((await first).isError).toBe(true)
  expect((await takeover)?.text).toContain('Desktop task: none')
  expect((await probe(b)).isError).toBe(true)
  await command('resume')
  expect((await probe(b)).isError).toBe(false)
  expect((await probe(b)).isError).toBe(true)
  await expect.poll(async () => (await command('status'))?.text).toContain('paused')
  await command('pause')
  expect(calls).toBe(3)
})

it.skipIf(process.platform !== 'darwin' || !process.env.DSH_S20_NATIVE_HELPER)('reports the real macOS helper permissions in the office profile', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'office-native-status-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  vi.stubEnv('DSH_OFFICE_DESKTOP', '1')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const patch = join(folder, 'helper.yml')
  await writeFile(patch, JSON.stringify([{ id: 'office-macos-desktop', config: { helperPath: process.env.DSH_S20_NATIVE_HELPER, agentPreset: 'office' } }]))
  const scaffold = await launchWebScaffold({ extraOverlayPath: [join(office, 'cordis.patch.yml'), patch], extraInstallAnchors: [join(office, 'package.json')],
    replayProvidersOnly: true, replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)), compareReplaySession: false })
  onTestFinished(() => scaffold.close())
  const owner = await scaffold.ctx.agents.create({ sessionId: SessionId('native-permission-status') })
  const cmd = (verb: string) => scaffold.ctx.commands.execute(owner.agent, '/device-control ' + verb, [], new AbortController().signal)
  expect((await cmd('status'))?.result.text).toContain('Desktop: dsh-cua')
  const actual = (await cmd('permissions'))?.result.text
  expect(actual).toMatch(/^Accessibility: (true|false)\nScreen Recording: (true|false)$/)
  if (actual && process.env.DSH_S20_CAPTURE_DIR) await writeFile(join(process.env.DSH_S20_CAPTURE_DIR, 'office-permissions.txt'), actual + '\n')
})
