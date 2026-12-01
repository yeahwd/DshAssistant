/** Measure one workplace turn independently at the adapter stream and through the account journal. */
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'

export const inject = ['appReady', 'agents', 'workplace', 'llm']

class MeterFixture extends LlmAdapter {
  async resolveModel(provider, id) { return { provider, id, name: id } }
  async *stream() {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Receipt' } }
    yield { type: 'usage', usage: { inputTokens: 15, cacheReadTokens: 3, outputTokens: 2, totalTokens: 20 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export function apply(ctx, config) {
  if (existsSync(config.result)) return
  const id = 'metering-review', provider = config.live ? 'minimax-cn' : 'meter-fixture'
  const model = config.live ? 'MiniMax-M3' : 'text'
  if (!config.live) ctx.effect(() => ctx.llm.registerAdapter([provider], new MeterFixture()))
  let calls = 0, usage, answer = ''
  ctx.on('llm/stream', async function* (options, next) {
    if (options.sessionId !== id) { yield* next(); return }
    if (++calls !== 1) throw new Error('Test permits one model call')
    for await (const chunk of next()) {
      if (chunk.type === 'usage') usage = chunk.usage
      if (chunk.type === 'block-end' && chunk.block.type === 'text') answer += chunk.block.text
      if (chunk.type === 'block-start' && chunk.blockType === 'tool-call') throw new Error('Test expects only text')
      yield chunk
    }
  })
  async function run() {
    const directory = ctx.workplace.directory, token = await directory.login('sam', config.key)
    const handle = await ctx.agents.create({ sessionId: id, meta: { cwd: config.cwd, agentPreset: 'minimal' },
      agentOptions: { provider, model } })
    const release = await directory.bindAgent(handle.agent.session.id, token)
    try {
      handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Reply with exactly Receipt.' }] }))
      await handle.agent.whenIdle()
      return { calls, usage, answered: answer.trim() === 'Receipt', terminal: handle.agent.session.snapshotEvents().at(-1)?.type }
    } finally {
      release()
      await handle.dispose()
      directory.logout(token)
    }
  }
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run().catch(() => ({ error: 'model-turn-unavailable' })).then(result => writeFile(config.result, JSON.stringify(result)))
  }))
}
