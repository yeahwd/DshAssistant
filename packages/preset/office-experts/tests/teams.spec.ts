import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { createScope } from '@deepseek-ai/dsh-scope'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { apply, Config } from '../src/teams.ts'

it('rejects ambiguous rosters and missing coordinator deadlines before publishing a tool', () => {
  const ctx = new Context()
  const member = { name: 'reviewer', instruction: 'Check dates.' }
  expect(() => { apply(ctx, { role: 'coordinator', members: [member] }) }).toThrow('timeoutMs')
  expect(() => { apply(ctx, { role: 'coordinator', timeoutMs: 500, members: [member, member] }) }).toThrow('distinct')
  expect(() => { apply(ctx, { role: 'coordinator', timeoutMs: 500, members: [{ ...member, name: 'bad name' }] }) }).toThrow('lowercase')
  expect(() => Config({ role: 'coordinator', timeoutMs: -1 })).toThrow()
})

it('releases the coordinator registration with its preset scope', async () => {
  const ctx = new Context()
  const prompt = ctx.plugin(SystemPrompt, {})
  await prompt
  const runtime = ctx.plugin(Tools)
  await runtime
  onTestFinished(async () => { await runtime.dispose(); await prompt.dispose() })
  const tools = ctx.get('tools')
  assert(tools)
  const key = {}
  const scope = createScope(ctx, key)
  await scope.ctx.plugin({ inject: ['tools'], apply(host: Context) {
    apply(host, { role: 'coordinator', timeoutMs: 500, members: [{ name: 'editor', instruction: 'Review the text.' }] })
  } })
  expect(tools.get('office_expert_team', key)).toBeDefined()
  await scope.dispose()
  expect(tools.get('office_expert_team', key)).toBeUndefined()
})
