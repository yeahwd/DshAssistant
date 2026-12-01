/** Scheduled file creation, durable pause and profile restart through the public CLI. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-automation-test'
export const inject = ['appReady', 'appExit', 'llm']
class Reply extends LlmAdapter {
  count = 0
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    const first = this.count++ === 0
    yield { type: 'block-start', index: 0, blockType: first ? 'tool-call' : 'text' }
    yield { type: 'block-end', index: 0, block: first
      ? { type: 'tool-call', id: 'automation-write', name: 'write', arguments: JSON.stringify({ file_path: 'automation-result.txt', content: 'AUTOMATION-OK\n' }) }
      : { type: 'text', text: 'AUTOMATION-OK' } }
    yield { type: 'finish', reason: { kind: first ? 'tool-calls' : 'stop' } }
  }
}
async function run(ctx, config) {
  const schedule = ctx.get('schedule')
  if (config.phase === 'resume') {
    const receipt = JSON.parse(await readFile(config.result, 'utf8'))
    assert.notEqual(receipt.firstPid, process.pid)
    assert.equal((await schedule.view({ id: receipt.id })).status, 'paused')
    assert.equal((await schedule.history({ id: receipt.id, limit: 10 })).records.length, 1)
    assert.equal(await readFile(join(config.workspace, 'automation-result.txt'), 'utf8'), 'AUTOMATION-OK\n')
    await schedule.edit({ id: receipt.id, action: 'delete' })
    assert.equal((await schedule.view({ id: receipt.id })).code, 'schedule_not_found')
    assert.ok((await readFile(config.log, 'utf8')).includes('AUTOMATION-OK'))
    await writeFile(config.result, JSON.stringify({ ...receipt, coldRestart: true, pausedRetained: true, historyRetained: true, deletionKeepsFilesAndSession: true }))
    return
  }
  const replay = config.fixture === undefined ? undefined : installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'automation-test', models: [{ id: 'text' }] }] })
  if (!config.live && replay === undefined) ctx.effect(() => ctx.llm.registerAdapter(['automation-test'], new Reply()))
  const requirement = { provider: 'automation-fixture', reference: 'local-report' }
  ctx.on('schedule/requirement', async (value, next) => value.provider === requirement.provider
    ? 'Use local-report resources in the linked workspace.' : next())
  const handle = await ctx.get('agents').create({ sessionId: 'office-automation-task', meta: { cwd: config.workspace, agentPreset: 'office' },
    agentOptions: { provider: config.live ? 'minimax-cn' : 'automation-test', model: config.live ? 'MiniMax-M3' : 'text' },
    setup: agentCtx => ctx.get('agentPresets').mount(agentCtx, 'office').then(() => undefined) })
  ctx.get('permissionPresets').set(handle.agent.session, 'workspace-write')
  try {
    const task = await schedule.create({ title: 'Daily local file', prompt: config.prompt ?? 'Write automation-result.txt with exactly AUTOMATION-OK followed by a newline. Preserve keep.txt. Do not use external services.',
      requirements: [requirement], timing: { kind: 'every', every_seconds: 3600 }, target: { kind: 'session', sessionId: handle.agent.id } })
    await schedule.edit({ id: task.id, action: 'update', patch: { active: false } })
    assert.equal((await schedule.run({ id: task.id })).id, task.id)
    await handle.agent.whenIdle()
    assert.equal(handle.agent.session.snapshotEvents().at(-1).data.reason.kind, 'completed')
    assert.equal(await readFile(join(config.workspace, 'automation-result.txt'), 'utf8'), 'AUTOMATION-OK\n')
    assert.equal(await readFile(join(config.workspace, 'keep.txt'), 'utf8'), 'Keep this user file.\n')
    const taskAfter = await schedule.view({ id: task.id })
    assert.equal(taskAfter.status, 'paused')
    const history = await schedule.history({ id: task.id, limit: 10 })
    assert.equal(history.records.length, 1)
    assert.equal(history.records[0].targetSessionId, handle.agent.id)
    const session = handle.agent.session
    const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
    const log = [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n'
    assert.ok(log.includes('Use local-report resources in the linked workspace.'))
    await writeFile(config.log, log)
    await ctx.get('sessionPersistence').flush()
    replay?.assertConsumed()
    const receipt = { firstPid: process.pid, id: task.id, occurrenceAt: history.records[0].scheduledAt, fileCreated: true, originalPreserved: true, manualPausedRun: true, model: config.live ? 'MiniMax-M3' : 'authored replay' }
    if (config.mode === 'bundle') {
      const manager = ctx.get('pluginManager')
      assert.equal((await manager.setBundleEnabled('@deepseek-ai/dsh-office-app', false)).application, 'applied')
      assert.equal((await ctx.get('schedule').view({ id: task.id })).status, 'paused')
      assert.equal((await ctx.get('schedule').history({ id: task.id, limit: 10 })).records.length, 1)
      assert.equal(await readFile(join(config.workspace, 'automation-result.txt'), 'utf8'), 'AUTOMATION-OK\n')
      assert.equal((await manager.setBundleEnabled('@deepseek-ai/dsh-office-app', true)).application, 'applied')
      receipt.unloadReload = true
    }
    await writeFile(config.result, JSON.stringify(receipt))
  } finally { await handle.dispose() }
}
/** Register the acceptance callback after all profile entries activate. */
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
