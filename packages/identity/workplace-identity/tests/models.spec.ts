/** Private model catalog publication and authenticated streaming on the workplace listener. */
import { once } from 'node:events'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { accountsSchema, Directory, workplaceDomain } from '../src/access.ts'
import { listen } from '../src/http.ts'
import { WorkplaceModels } from '../src/models.ts'

it('publishes only authorized models, keeps upstream keys private, and revokes inference at the next request', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workplace-models-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'models.json')
  const models = await WorkplaceModels.open(file, undefined)
  const accounts = accountsSchema.parse([{ user: 'lead', org: 'north', role: 'admin' }, { user: 'staff', org: 'north', role: 'member' },
    { user: 'southlead', org: 'south', role: 'admin' }])
  let state = structuredClone(workplaceDomain.global.initial)
  const db = { global: { get: () => state, set: async (next: typeof state) => { state = structuredClone(next) } } }
  const d = new Directory(db, { authenticate: async () => undefined }, 60000, 8, true)
  onTestFinished(() => d.stop())
  await d.bootstrap(accounts)
  const lead = d.openSession('lead'), staff = d.openSession('staff'), other = d.openSession('southlead')
  const auth: (string | undefined)[] = [], bodies: Record<string, unknown>[] = []
  const upstream = createServer((req, res) => {
    void (async () => {
      const parts: Buffer[] = []
      for await (const part of req) {
        if (!Buffer.isBuffer(part)) throw new Error('Invalid test request')
        parts.push(part)
      }
      bodies.push(JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string, unknown>)
      auth.push(req.headers.authorization)
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: [DONE]\n\n')
    })().catch(() => { res.destroy() })
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  onTestFinished(() => new Promise<void>((resolve) => { upstream.close(() => { resolve() }); upstream.closeAllConnections() }))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw new Error('Missing loopback port')
  const form = new URLSearchParams({ modelRevision: '0', operation: 'save', modelId: 'assistant', name: 'Office model',
    upstream: 'private-engine', contextWindow: '32000', maxTokens: '4096', base: 'http://127.0.0.1:' + String(address.port) + '/v1',
    apiKey: 'upstream-secret', published: 'on' })
  await expect(models.change(d, staff, form)).rejects.toMatchObject({ status: 403 })
  await models.change(d, lead, form)
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  expect(await readFile(file, 'utf8')).toContain('private-engine')
  await expect(models.change(d, lead, form)).rejects.toMatchObject({ status: 409 })
  const stored = await WorkplaceModels.open(file, undefined)
  expect(stored.management(d, lead).models).toHaveLength(1)
  expect(JSON.stringify(stored.management(d, lead))).not.toContain('upstream-secret')
  expect(stored.management(d, other).models).toHaveLength(0)
  const redirected = new URLSearchParams(form)
  redirected.set('modelRevision', '1')
  redirected.set('base', 'https://other.example/v1')
  redirected.delete('apiKey')
  await expect(models.change(d, lead, redirected)).rejects.toMatchObject({ status: 400 })
  const { grant } = models.issue(d, staff)
  expect(models.catalog(d, grant)).toEqual([])
  const authorize = new URLSearchParams({ revision: '0', modelId: 'assistant', operation: 'grant' })
  await expect(models.authorize(d, staff, 'north', authorize)).rejects.toMatchObject({ status: 403 })
  await models.authorize(d, lead, 'north', authorize)
  await expect(models.authorize(d, lead, 'north', authorize)).rejects.toMatchObject({ status: 409 })
  const server = await listen(d, 0, 8192, undefined, undefined, models, { bodyBytes: 8192, timeoutMs: 10000 })
  onTestFinished(server.close)
  const headers = { authorization: 'Bearer ' + grant, 'content-type': 'application/json' }
  const catalog: unknown = await (await fetch(server.origin + '/v1/models', { headers })).json()
  expect(catalog).toEqual({ object: 'list', data: [{ id: 'assistant', name: 'Office model', contextWindow: 32000, maxTokens: 4096 }] })
  const chat = (model: string) => fetch(server.origin + '/v1/chat/completions', { method: 'POST', headers,
    body: JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: 'hi' }], tools: [], base_url: 'https://wrong.example' }) })
  expect((await chat('unknown')).status).toBe(403)
  const result = await chat('assistant')
  expect(result.status).toBe(200)
  expect(await result.text()).toBe('data: [DONE]\n\n')
  expect(auth).toEqual(['Bearer upstream-secret'])
  expect(bodies[0]).toMatchObject({ model: 'private-engine', tools: [], max_tokens: 4096 })
  expect(bodies[0]).not.toHaveProperty('base_url')
  const credential = await fetch(server.origin + '/api/self', { method: 'POST', headers: { authorization: 'Bearer ' + grant }, body: new URLSearchParams() })
  expect(credential.status).toBe(401)
  await models.authorize(d, lead, 'north', new URLSearchParams({ revision: '1', modelId: 'assistant', operation: 'revoke' }))
  expect((await chat('assistant')).status).toBe(403)
  d.logout(staff)
  expect((await fetch(server.origin + '/v1/models', { headers })).status).toBe(403)
  expect(auth).toHaveLength(1)
})
