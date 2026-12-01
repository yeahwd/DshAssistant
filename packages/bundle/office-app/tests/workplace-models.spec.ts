/** Employee model discovery through the same registry used by the conversation picker. */
import { once } from 'node:events'
import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { expect, it, onTestFinished } from 'vitest'
import { liveConfig } from '../../../settings/settings/tests/live-config.ts'
import { registerWorkplaceModels } from '../src/workplace-models.ts'

it('lists an authorized model at first login and withdraws the route when the company loses access', async () => {
  const model = { id: 'writer', name: 'Office writer', contextWindow: 12000, maxTokens: 2048 }
  let authorized = true
  const server = createServer((req, res) => {
    if (req.url !== '/v1/models' || req.headers.authorization !== 'Bearer employee-grant') {
      res.writeHead(403).end()
      return
    }
    res.end(JSON.stringify({ data: authorized ? [model] : [] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      })
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a loopback port')
  await ctx.plugin(LlmRuntime)
  await liveConfig(ctx, DefaultModel, { provider: 'workplace', model: model.id })
  await registerWorkplaceModels(ctx, `http://127.0.0.1:${address.port}`, 'employee-grant', 1000)
  expect(await ctx.llm.listModels('workplace')).toMatchObject([{ id: model.id, name: model.name }])
  authorized = false
  await expect.poll(() => ctx.llm.listProviders(), { timeout: 5000 }).toEqual([])
})
