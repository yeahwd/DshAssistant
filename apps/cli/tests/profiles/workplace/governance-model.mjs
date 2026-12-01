/** Verify a single real provider request and local denials using the same bound Session. */
import { writeFile } from 'node:fs/promises'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export const inject = ['appReady', 'workplace', 'agents', 'llm']

export function apply(ctx, config) {
  const directory = ctx.workplace.directory
  async function check() {
    const admin = await directory.login('ada', config.adminKey), member = await directory.login('sam', config.memberKey)
    const provider = 'minimax-cn', model = 'MiniMax-M3', id = 's34-model-scope'
    const handle = await ctx.agents.create({ sessionId: id, meta: { cwd: process.cwd(), agentPreset: 'default' }, agentOptions: { provider, model } })
    const unbind = await directory.bindAgent(handle.agent.session.id, member)
    try {
      const request = async () => {
        const messages = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Reply with exactly ' + config.challenge }] })]
        let answer = '', terminal
        for await (const chunk of ctx.llm.stream({ provider, model, messages, sessionId: handle.agent.session.id,
          maxTokens: 768, signal: AbortSignal.timeout(60000) })) {
          if (chunk.type === 'block-end' && chunk.block.type === 'text') answer += chunk.block.text
          if (chunk.type === 'finish') terminal = chunk.reason
        }
        return { kind: terminal?.kind, code: terminal?.failure?.code, status: terminal?.failure?.status,
          policy: terminal?.failure?.message === 'Organization policy denied this model request', matched: answer.trim() === config.challenge }
      }
      const before = await request()
      if (!before.policy) return { before }
      const base = { maxActiveJobs: null, connectors: [], retentionDays: null }
      await directory.setPolicy(admin, 'north', 0, { ...base, models: [provider + ' ' + model] })
      const allowed = await request()
      await directory.setPolicy(admin, 'north', 1, { ...base, models: [] })
      return { before, allowed, after: await request() }
    } finally {
      unbind()
      await handle.dispose()
      directory.logout(admin)
      directory.logout(member)
    }
  }
  ctx.effect(() => ctx.appReady.onReady(() => {
    void check().catch(() => ({ error: 'model-check-unavailable' })).then(result => writeFile(config.result, JSON.stringify(result)))
  }))
}
