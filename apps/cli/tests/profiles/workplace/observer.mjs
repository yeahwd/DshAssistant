/** Test-only bridge to a trusted host task. Installed only in the temporary acceptance profile. */
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import assert from 'node:assert/strict'

class RosterReply extends LlmAdapter {
  step = 0
  async resolveModel(provider, id) {
    return { provider, id, name: id }
  }
  async *stream() {
    if (this.step++ === 0) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield {
        type: 'block-end',
        index: 0,
        block: { type: 'tool-call', id: 'directory-read', name: 'read_workplace_roster', arguments: '{}' },
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield {
        type: 'block-end',
        index: 0,
        block: { type: 'text', text: 'The north organization has two active members.' },
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}
export const inject = ['appReady', 'appExit', 'agents', 'agentPresets', 'tools', 'llm']
export function apply(ctx, config) {
  const replay = config.fixture
    ? installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'workplace-test', models: [{ id: 'text' }] }] })
    : undefined
  if (!replay) ctx.effect(() => ctx.llm.registerAdapter(['workplace-test'], new RosterReply()))
  ctx.effect(() =>
    ctx.appReady.onReady(() => {
      let handle, selected
      const signal = new AbortController().signal
      const modelSelection = { provider: 'workplace-test', model: 'text' }
      async function dispatch(input) {
        if (input.action === 'exit') {
          selected?.dispose()
          await handle?.dispose()
          process.off('message', onMessage)
          process.disconnect()
          return ctx.appExit(0)
        }
        if (input.action === 'unload') {
          selected?.dispose()
          selected = undefined
          await handle?.dispose()
          handle = undefined
          const entry = [...ctx.get('loader').entries()].find((row) => row.options?.name === '@deepseek-ai/dsh-workplace-identity')
          if (!entry?.fiber) throw new Error('Missing active workplace plugin')
          await entry.fiber.dispose()
          return { removed: ctx.get('workplace') === undefined }
        }
        if (input.action === 'bind') {
          handle = await ctx.agents.create({
            sessionId: 'workplace-task',
            meta: { cwd: config.cwd, agentPreset: 'default' },
            agentOptions: modelSelection,
          })
          await ctx.get('workplace').directory.bindAgent(handle.agent.session.id, input.token)
          selected = await ctx.tools.resolve({ agent: handle.agent, signal, modelSelection })
          handle.agent.followup(
            createUserMessage({
              source: { kind: 'user' },
              content: [{ type: 'text', text: input.prompt ?? 'Read my organization roster.' }],
            }),
          )
          await handle.agent.whenIdle()
          const events = handle.agent.session.snapshotEvents()
          const result = events.find((e) => e.type === 'tool/result')
          assert.equal(result?.data.message.isError, false)
          assert.match(JSON.stringify(result.data.message.content), /rita/u)
          assert.doesNotMatch(JSON.stringify(result.data.message.content), /lee/u)
          replay?.assertConsumed()
          const header = sessionFormatCatalog.encodeCurrentHeader(
            { ...handle.agent.session.header, delegationDepth: handle.agent.session.header.delegationDepth ?? 0 },
            handle.agent.session.inheritedEventCount,
          )
          return {
            log:
              [header, ...events.map((e) => sessionFormatCatalog.encodeCurrentEvent(e))]
                .map((e) => JSON.stringify(e))
                .join('\n') + '\n',
          }
        }
        if (input.action === 'saved-tool') {
          const denied = await ctx.tools.execute({
            agent: handle.agent,
            signal,
            toolSet: selected,
            calls: [{ type: 'tool-call', id: 'recheck', name: 'read_workplace_roster', arguments: '{}' }],
          })
          return { denied: denied.results[0].result.isError }
        }
        throw new Error('Unexpected fixture command')
      }
      const onMessage = async (input) => {
        try {
          const value = await dispatch(input)
          if (input.action !== 'exit') process.send({ id: input.id, value })
        } catch (error) {
          process.send({ id: input.id, error: String(error) })
        }
      }
      process.on('message', onMessage)
      process.send({ ready: true, origin: ctx.get('workplace').origin })
      return () => process.off('message', onMessage)
    }),
  )
}
