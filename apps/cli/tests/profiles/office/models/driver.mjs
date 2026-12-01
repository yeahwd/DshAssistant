/** Real model acceptance through the office profile; receipts contain no provider diagnostics. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export const name = 'office-model-test'
export const inject = ['appReady', 'appExit', 'llm']

async function run(ctx, config) {
  if (config.phase === 'negative') {
    const handle = await ctx.get('agents').create({ sessionId: `s06-${config.case}`,
      meta: { cwd: config.workspace, agentPreset: 'office' },
      agentOptions: { provider: 'minimax-cn', model: 'MiniMax-M3' },
      setup: agentCtx => ctx.get('agentPresets').mount(agentCtx, 'office').then(() => undefined) })
    try {
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Reply S06-CONNECTION. Do not use tools or change files.' }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      const end = handle.agent.session.snapshotEvents().at(-1)
      assert.equal(end.type, 'turn/end')
      assert.equal(end.data.reason.kind, 'error')
      assert.equal(end.data.reason.error.code, config.expectedCode)
      assert.equal(await readFile(join(config.workspace, 'keep.txt'), 'utf8'), 'Keep this user file.\n')
      await ctx.get('sessionPersistence').flush()
      await writeFile(config.negativeResult, JSON.stringify({ case: config.case, code: end.data.reason.error.code, state: 'rejected', originalFilePreserved: true }, null, 2) + '\n')
    } finally { await handle.dispose() }
    return
  }
  if (config.phase === 'resume') {
    const receipts = JSON.parse(await readFile(config.result, 'utf8'))
    const lastSelection = receipts.at(-1)
    assert.deepEqual(ctx.get('agentDefaultModel').currentSelection(), { provider: lastSelection.provider, model: lastSelection.model })
    for (const receipt of receipts.filter(item => item.status === 'passed')) {
      const handle = await ctx.get('agents').resume({ resumeSessionId: `s06-${receipt.provider}`,
        setup: agentCtx => ctx.get('agentPresets').mount(agentCtx, 'office').then(() => undefined) })
      try {
        assert.deepEqual(handle.agent.model.current(), { provider: receipt.provider, model: receipt.model })
        assert.equal(await readFile(join(config.workspace, `${receipt.provider}.txt`), 'utf8'), 'S06-MODEL-OK\n')
        receipt.selectionRestoredAfterProcessRestart = true
        receipt.defaultSelectionRestoredAfterProcessRestart = true
      } finally { await handle.dispose() }
    }
    await writeFile(config.result, JSON.stringify(receipts, null, 2) + '\n')
    return
  }
  const receipts = []
  for (const provider of ['deepseek-account', 'minimax-cn']) {
    const receipt = { provider, status: 'not_started' }
    receipts.push(receipt)
    let handle
    try {
      const models = await ctx.get('llm').listModels(provider)
      receipt.models = models.map(model => model.id)
      const model = models.find(model => model.id === 'MiniMax-M3') ?? models[0]
      if (model === undefined) { receipt.status = 'no_available_models'; continue }
      receipt.model = model.id
      handle = await ctx.get('agents').create({
        sessionId: `s06-${provider}`, meta: { cwd: config.workspace, agentPreset: 'office' },
        agentOptions: { provider, model: model.id },
        setup: agentCtx => ctx.get('agentPresets').mount(agentCtx, 'office').then(() => undefined),
      })
      ctx.get('permissionPresets').set(handle.agent.session, 'danger-full-access')
      handle.agent.model.select({ provider, model: model.id })
      await ctx.get('agentDefaultModel').saveSelection({ provider, model: model.id })
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text:
        `Use write to create ${provider}.txt with exactly S06-MODEL-OK followed by a newline. Leave keep.txt unchanged. Reply S06-DONE.` }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      const events = handle.agent.session.snapshotEvents()
      const last = events.at(-1)
      receipt.end = last?.type === 'turn/end' ? last.data.reason.kind : last?.type
      receipt.failureCodes = events.filter(event => event.type === 'turn/end' && event.data.reason.kind === 'error').map(event => event.data.reason.error.code)
      if (receipt.end !== 'completed') { receipt.status = 'model_failed'; continue }
      assert.equal(await readFile(join(config.workspace, `${provider}.txt`), 'utf8'), 'S06-MODEL-OK\n')
      assert.equal(await readFile(join(config.workspace, 'keep.txt'), 'utf8'), 'Keep this user file.\n')
      await ctx.get('sessionPersistence').flush()
      receipt.status = 'passed'
      receipt.artifact = 'S06-MODEL-OK\n'
      receipt.originalFilePreserved = true
    } catch (error) {
      receipt.status = 'failed'
      receipt.code = typeof error?.code === 'string' ? error.code : error?.name ?? 'Error'
    } finally {
      await handle?.dispose()
      await writeFile(config.result, JSON.stringify(receipts, null, 2) + '\n')
    }
  }
  assert.equal(receipts.length, 2)
  assert.ok(receipts.every(receipt => receipt.status === 'passed'), 'Both real providers must complete the file task')
}

/** Run only after the profile is ready; shutdown belongs to the application service. */
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), () => exit(1))
  }))
}
