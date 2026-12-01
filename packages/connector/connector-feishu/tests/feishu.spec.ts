/** Loopback protocol tests with real credential storage and the shared connection owner. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Authorization from '@deepseek-ai/dsh-authorization'
import Connectors, { type ConnectorId, type ConnectorRecord, type ConnectorOperation, type ConnectorOperationId } from '@deepseek-ai/dsh-connector'
import { credentialRef, credentialKey } from '@deepseek-ai/dsh-credentials'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import * as Feishu from '../src/index.ts'
import { actions, type Family } from '../src/actions.ts'
import { endpoint } from '../src/http.ts'

async function fixture(family: Family = 'calendar') {
  const root = await mkdtemp(join(tmpdir(), 'connector-feishu-'))
  const ctx = new Context()
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()
  const state = { challenge: '', scopes: '', tokens: 0, account: 'user', refresh: '', revoked: [] as string[], loseWrite: false, retryRead: false, cancelled: false, attachments:false, code: 0, http: 200, calls: [] as { url: URL; body: Record<string, unknown>; method: string }[] }
  const faults: unknown[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const route = routes.get(url.pathname)
    if (route !== undefined) { route(req, res); return }
    if (url.pathname.startsWith('/connectors/')) { res.writeHead(404).end(); return }
    void (async () => {
      const chunks: Buffer[] = []; for await (const chunk of req) { assert(Buffer.isBuffer(chunk)); chunks.push(chunk) }
      const raw = Buffer.concat(chunks).toString()
      const json = (value: object, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (url.pathname === '/token') {
        expect(req.headers['content-type']).toBe('application/json')
        const body = JSON.parse(raw) as Record<string, string>
        expect(body.client_secret).toBe('fixture-private-secret')
        if (body.grant_type === 'refresh_token') expect(body.refresh_token).toBe(state.refresh)
        else expect(createHash('sha256').update(body.code_verifier ?? '').digest('base64url')).toBe(state.challenge)
        state.tokens++; state.refresh = `private-refresh-${state.tokens}`
        json({ code: 0, access_token: `private-access-${state.tokens}`, refresh_token: state.refresh, token_type: 'Bearer', expires_in: 3600, scope: state.scopes }); return
      }
      if (url.pathname === '/me') { json({ code: 0, data: { open_id: state.account, tenant_key: 'tenant', name: 'Test user' } }); return }
      if (url.pathname === '/revoke') {
        state.revoked.push(new URLSearchParams(raw).get('token') ?? '')
        res.setHeader('x-tt-logid', 'test-request-' + state.revoked.length)
        json({ code: state.code })
        return
      }
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>
      state.calls.push({ url, body, method: req.method ?? '' })
      if (req.method !== 'GET' && state.loseWrite) { req.socket.destroy(); return }
      if (state.retryRead) { state.retryRead = false; res.writeHead(429, { 'retry-after': '0' }).end(); return }
      if (state.attachments) { json({ code:0,data:{ has_more:true,page_token:'next',items:[{ message_id:'m1',msg_type:'file',body:{ content:JSON.stringify({ file_name:'notes.md',file_key:'k1' }) } }] } });return }
      if (state.cancelled) { json({ code:0,data:{ event:{ event_id:'e1',status:'cancelled' } } }); return }
      json({ code: state.code, data: { items: [url.searchParams.get('page_token') === 'next' ? 'second' : 'first'], page_token: 'next', content: body, echo: req.headers.authorization } }, state.http)
    })().catch((error: unknown) => { faults.push(error); res.destroy(error instanceof Error ? error : undefined) })
  })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => {
      if (error === undefined) resolve(); else reject(error)
    }))
    await rm(root, { recursive: true, force: true })
    expect(faults).toEqual([])
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address(); assert(address !== null && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  await ctx.plugin(LocalCredentialProvider, { path: join(root, 'credentials.yml'), watch: false })
  await ctx.plugin(Authorization)
  await ctx.credentials.set(credentialRef('FEISHU_TEST_SECRET'), 'fixture-private-secret')
  const connections = new Map<ConnectorId, ConnectorRecord>()
  const operations = new Map<ConnectorOperationId, ConnectorOperation>()
  ctx.provide('storageDomain', { open: async () => ({ table: (name: string) => {
    const rows = name === 'connections' ? connections : operations
    return { get: (id: never) => rows.get(id), entries: () => rows.entries(),
      put: async (id: never, value: never) => { rows.set(id, value) } }
  }, close: async () => {} }) })
  const tools = new Map<string, ToolDefinition>()
  ctx.provide('tools', { register: (tool: ToolDefinition) => { tools.set(tool.name, tool); return () => { tools.delete(tool.name) } } })
  const approval = { allowed: true }
  ctx.provide('approval', { request: async () => approval.allowed ? 'allowed-once' : 'denied' })
  ctx.provide('webServer', { getOrigin: () => origin, register: (route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void }) => { routes.set(route.path, route.handler); return () => { routes.delete(route.path) } } })
  await ctx.plugin(Connectors, { requestTimeoutMs: 30_000, maxResultBytes: 4096 })
  const config: Feishu.Config = { connections: [{ id: 'test', title: 'Test Feishu', family, clientId: 'test-app', clientSecretRef: 'FEISHU_TEST_SECRET', resourceIds: ['allowed'], allowWrites: true }], issuer: origin, authorizationEndpoint: `${origin}/authorize`, tokenEndpoint: `${origin}/token`, userInfoEndpoint: `${origin}/me`, revocationEndpoint: `${origin}/revoke`, apiOrigin: origin, allowLoopbackHttp: true, requestTimeoutMs: 30_000, attemptTimeoutMs: 30_000, maxResponseBytes: 4096 }
  const fiber = await ctx.plugin(Feishu, config)
  const service = ctx.get('connectors'); assert(service)
  const id = 'test' as ConnectorId
  const start = async () => {
    await service.connect(id)
    let url: string | undefined
    await expect.poll(async () => { url = (await service.list())[0]?.authorization?.url; return url }).toBeDefined()
    assert(url); const login = new URL(url)
    expect(login.searchParams.get('code_challenge_method')).toBe('S256')
    state.challenge = login.searchParams.get('code_challenge') ?? ''; state.scopes = login.searchParams.get('scope') ?? ''
    const callback = new URL(login.searchParams.get('redirect_uri') ?? '')
    callback.searchParams.set('state', login.searchParams.get('state') ?? ''); callback.searchParams.set('code', 'fixture-code'); callback.searchParams.set('iss', origin)
    return callback
  }
  const login = async () => { const url = await start(); expect((await fetch(url)).status).toBe(204); await expect.poll(async () => (await service.list())[0]?.authorization?.phase).toBe('authorized'); return url }
  const execution = { agent: {}, signal: new AbortController().signal } as ToolRunContext
  return { ctx, state, service, id, start, login, fiber, tools, approval, execution }
}

it('exchanges PKCE JSON tokens, rotates refresh tokens, pages and removes both tokens on revoke', async () => {
  const f = await fixture(); const callback = await f.login()
  expect((await fetch(callback)).status).toBe(404)
  const args = { resourceId: 'allowed', pageSize: 50 }
  expect(await f.service.read(f.id, 'list_events', args)).toMatchObject({ value: { items: ['first'], echo: 'Bearer [redacted]' } })
  expect(await f.service.read(f.id, 'list_events', { ...args, pageToken: 'next' })).toMatchObject({ value: { items: ['second'] } })
  await f.service.refresh(f.id); await f.service.refresh(f.id)
  expect(f.state.tokens).toBe(3)
  await f.service.revoke(f.id)
  expect(f.state.revoked).toEqual(['private-refresh-3', 'private-access-3'])
  expect(await f.ctx.credentials.readRecord(credentialKey('connector-feishu', 'test'))).toBeUndefined()
  await expect(f.service.read(f.id, 'list_events', args)).rejects.toMatchObject({ details: { kind: 'revoked' } })
  expect(JSON.stringify(await f.service.list())).not.toContain('private-')
})

it('records Feishu request references only after both tokens receive a successful business response', async () => {
  const f = await fixture()
  await f.login()
  const account = 'tenant:user', pin = await f.service.workplaceGrant(f.id, account)
  assert(pin)
  const confirmations: string[][] = []
  const withdraw = () => f.service.revokeWorkplaceGrant(f.id, account, pin, () => true, async (refs) => { confirmations.push(refs) })
  f.state.code = 99991400
  await expect(withdraw()).rejects.toMatchObject({ details: { kind: 'rate-limited' } })
  expect(confirmations).toEqual([])
  f.state.code = 0
  await withdraw()
  expect(confirmations).toEqual([['test-request-2','test-request-3']])
  expect(await f.service.clearWorkplaceGrant(f.id, account, pin)).toBe(true)
})

it('rejects wrong state and issuer, records denial, cancels and disposes callback routes and tools', async () => {
  const f = await fixture(); const callback = await f.start()
  const wrong = new URL(callback); wrong.searchParams.set('state', 'bad')
  expect((await fetch(wrong)).status).toBe(400)
  const issuer = new URL(callback); issuer.searchParams.set('iss', 'https://elsewhere.example')
  expect((await fetch(issuer)).status).toBe(400)
  callback.searchParams.set('error', 'access_denied'); callback.searchParams.delete('code')
  await fetch(callback)
  await expect.poll(async () => (await f.service.list())[0]?.authorization?.phase).toBe('cancelled')
  const pending = await f.start(); await f.service.cancel(f.id)
  expect((await fetch(pending)).status).toBe(404)
  const unloading = await f.start(); await f.fiber.dispose()
  expect((await fetch(unloading)).status).toBe(404); expect(f.tools.size).toBe(0); expect(f.state.tokens).toBe(0)
})

it('rejects resource escapes and invalid time zones before admitting writes, and requires approval', async () => {
  const f = await fixture(); await f.login()
  const input = { resourceId: 'allowed', summary: 'Test', start: 1800000000, end: 1800003600, timeZone: 'Asia/Shanghai' }
  await expect(f.service.execute(f.id, 'create_event', { ...input, timeZone: 'invalid-zone' }, f.execution)).rejects.toMatchObject({ details: { kind: 'invalid' } })
  await expect(f.service.read(f.id, 'get_event', { resourceId: 'other', eventId: 'x' })).rejects.toMatchObject({ details: { kind: 'scope' } })
  await expect(f.service.read(f.id, 'get_event', { resourceId: 'allowed', eventId: '..' })).rejects.toMatchObject({ details: { kind: 'invalid' } })
  f.approval.allowed = false
  await expect(f.service.execute(f.id, 'create_event', input, f.execution)).rejects.toMatchObject({ details: { kind: 'approval' } })
  expect(f.state.calls).toHaveLength(0); expect((await f.service.list())[0]?.pending).toEqual([])
  f.approval.allowed = true
  await f.service.execute(f.id, 'create_event', input, f.execution)
  expect(f.state.calls[0]?.body).toMatchObject({ start_time: { timestamp: '1800000000', timezone: 'Asia/Shanghai' }, need_notification: false })
  expect(f.state.calls[0]?.url.searchParams.get('idempotency_key')).toHaveLength(36)
  await f.service.execute(f.id, 'cancel_event', { resourceId: 'allowed', eventId: 'event' }, f.execution)
  expect(f.state.calls[1]?.method).toBe('DELETE')
})

it.each(['documents', 'messaging'] as const)('executes %s reads and approved text writes with fixed resource destinations', async (family) => {
  const f = await fixture(family); await f.login()
  await f.service.read(f.id, family === 'documents' ? 'read_document' : 'list_messages', { resourceId: 'allowed', ...(family === 'messaging' ? { pageSize: 10 } : {}) })
  await f.service.execute(f.id, family === 'documents' ? 'append_text' : 'send_text', { resourceId: 'allowed', text: 'Fixture text' }, f.execution)
  const write = f.state.calls[1]; assert(write)
  if (family === 'documents') {
    expect(write.url.pathname).toBe('/open-apis/docx/v1/documents/allowed/blocks/allowed/children')
    expect(write.url.searchParams.get('client_token')).toHaveLength(36)
    expect(write.body.children).toEqual([{ block_type: 2, text: { elements: [{ text_run: { content: 'Fixture text' } }] } }])
  } else {
    expect(write.body).toMatchObject({ receive_id: 'allowed', msg_type: 'text', content: '{"text":"Fixture text"}' })
    expect(write.body.uuid).toHaveLength(36)
  }
})

it('keeps a lost message response unknown and blocks duplicates after reconnect', async () => {
  const f = await fixture('messaging'); await f.login(); f.state.loseWrite = true
  const input = { resourceId: 'allowed', text: 'Submit once' }
  await expect(f.service.execute(f.id, 'send_text', input, f.execution)).rejects.toMatchObject({ details: { kind: 'unknown' } })
  const receipt = (await f.service.list())[0]?.pending[0]; assert(receipt)
  await f.login(); f.state.loseWrite = false
  expect(await f.service.reconcile(receipt.id)).toBe('unknown')
  await expect(f.service.execute(f.id, 'send_text', input, f.execution)).rejects.toMatchObject({ details: { kind: 'unknown' } })
  expect(f.state.calls).toHaveLength(1)
})

it('handles HTTP 200 permission failures and rate limits without retrying, and rejects account-changing refresh', async () => {
  const f = await fixture(); await f.login()
  const input = { resourceId: 'allowed', pageSize: 50 }
  f.state.code = 99991679
  await expect(f.service.read(f.id, 'list_events', input)).rejects.toMatchObject({ details: { kind: 'scope' } })
  f.state.http = 429; f.state.code = 99991400
  await expect(f.service.read(f.id, 'list_events', input)).rejects.toMatchObject({ details: { kind: 'rate-limited' } })
  expect(f.state.calls).toHaveLength(2)
  f.state.account = 'different'
  await expect(f.service.refresh(f.id)).rejects.toMatchObject({ details: { kind: 'scope' } })
})

it('validates configured destinations and omits all mutation tools in read-only mode', () => {
  for (const value of ['http://example.com', 'https://user:secret@example.com', 'https://example.com/#fragment']) expect(() => endpoint(value, false)).toThrow()
  expect(() => endpoint('http://127.0.0.1', false)).toThrow()
  expect(endpoint('http://127.0.0.1', true).hostname).toBe('127.0.0.1')
  for (const family of ['calendar', 'documents', 'messaging'] as const) expect(actions(family, ['allowed'], false).every(action => !action.write)).toBe(true)
})

it('retries a rate-limited read and checks a lost cancellation using the original event identity', async () => {
  const f = await fixture(); await f.login()
  const target = { resourceId: 'allowed', eventId: 'e1' }
  f.state.retryRead = true
  await f.service.read(f.id, 'get_event', target)
  expect(f.state.calls.map(row => row.method)).toEqual(['GET','GET'])
  f.state.loseWrite = true
  await expect(f.service.execute(f.id, 'cancel_event', target, f.execution)).rejects.toMatchObject({ details:{ kind:'unknown' } })
  const receipt = (await f.service.list())[0]?.pending[0]; assert(receipt)
  expect(await f.service.reconcile(receipt.id)).toBe('unknown')
  f.state.cancelled = true
  expect(await f.service.reconcile(receipt.id)).toBe('succeeded')
  expect(f.state.calls.map(row=>row.method)).toEqual(['GET','GET','DELETE','GET','GET'])
  expect(f.state.calls.at(-1)?.url.pathname).toBe('/open-apis/calendar/v4/calendars/allowed/events/e1')
})

it('lists attachment references only from an admitted chat and preserves pagination',async()=>{
  const f=await fixture('messaging');await f.login();f.state.attachments=true
  await expect(f.service.read(f.id,'list_attachments',{ resourceId:'other',pageSize:5 })).rejects.toMatchObject({ details:{ kind:'scope' } })
  const result=await f.service.read(f.id,'list_attachments',{ resourceId:'allowed',pageSize:5 })
  expect(result.value).toEqual({ items:[{ messageId:'m1',fileName:'notes.md',fileKey:'k1' }],hasMore:true,pageToken:'next' })
  expect(f.state.calls).toHaveLength(1)
})
