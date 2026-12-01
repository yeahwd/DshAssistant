import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import Authorization from '@deepseek-ai/dsh-authorization'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import Connectors, { type ConnectorId, type ConnectorRecord, type ConnectorOperation, type ConnectorOperationId } from '@deepseek-ai/dsh-connector'
import * as OAuth from '../src/index.ts'

async function fixture(docsAndMail = false) {
  const root = await mkdtemp(join(tmpdir(), 'connector-oauth-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()
  const state = { scope: 'read write', tokens: 0, refreshes: 0, revoked: 0, writes: 0, reads: 0, loseWrite: false, failRevoke: false, expired: false, forbidden: false, rejectRefresh: false, account: 'test-account', challenge: '', refreshToken: '', lookup: 'succeeded', entered: Promise.withResolvers<undefined>(), release: Promise.withResolvers<undefined>(), holdToken: false }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const callback = routes.get(url.pathname)
    if (callback !== undefined) { callback(req, res); return }
    void (async () => {
      const json = (value: object, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
      if (url.pathname === '/token') {
        const chunks: Buffer[] = []; for await (const chunk of req) { assert(Buffer.isBuffer(chunk)); chunks.push(chunk) }
        const form = new URLSearchParams(Buffer.concat(chunks).toString())
        if (form.get('grant_type') === 'refresh_token') {
          if (state.rejectRefresh || form.get('refresh_token') !== state.refreshToken) { json({ error: 'invalid_grant' }, 400); return }
          state.refreshes++
        } else {
          expect(createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')).toBe(state.challenge)
          expect(form.get('code')).toBe('fixture-code')
        }
        state.tokens++; state.refreshToken = `private-refresh-${state.tokens}`
        if (state.holdToken) { state.entered.resolve(undefined); await state.release.promise }
        json({ access_token: `private-access-${state.tokens}`, refresh_token: state.refreshToken, token_type: 'Bearer', expires_in: 3600, scope: state.scope }); return
      }
      if (url.pathname === '/me') { json({ id: state.account, name: 'Test account' }); return }
      if (url.pathname === '/revoke') { state.revoked++; json({}, state.failRevoke ? 503 : 200); return }
      if (state.expired) { json({}, 401); return }
      if (state.forbidden) { json({}, 403); return }
      if (docsAndMail && url.pathname === '/fixture/mail') { json({ messages:[{ id:'mail-1',attachments:[{ name:'brief.txt',size:12 }] }] });return }
      if (docsAndMail && url.pathname === '/fixture/doc') { json({ id:'doc-1',revision:'v1',text:'Review notes' });return }
      if (url.pathname === '/items') {
        state.reads++; json({ items: [url.searchParams.get('cursor') === 'next' ? 'second' : 'first'], cursor: 'next', echo: req.headers.authorization }); return
      }
      if (url.pathname === '/write') {
        state.writes++; assert(req.headers['idempotency-key']); if (state.loseWrite) req.socket.destroy(); else json({ saved: true }); return
      }
      if (url.pathname === '/lookup') { json({ status: state.lookup }); return }
      res.writeHead(404).end()
    })().catch((error: unknown) => { res.destroy(error instanceof Error ? error : undefined) })
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  onTestFinished(async () => {
    state.release.resolve(undefined)
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close((error) => { if (error === undefined) resolve(); else reject(error) }))
  })
  const address = server.address(); assert(address !== null && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const ctx = new Context(); onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(LocalCredentialProvider, { path: join(root, 'credentials.yml'), watch: false })
  await ctx.plugin(Authorization)
  const connections = new Map<ConnectorId, ConnectorRecord>()
  const operations = new Map<ConnectorOperationId, ConnectorOperation>()
  ctx.provide('storageDomain', { open: async () => ({ table: (name: string) => {
    const rows = name === 'connections' ? connections : operations
    return { get: (id: never) => rows.get(id), entries: () => rows.entries(),
      put: async (id: never, value: never) => { rows.set(id, value) } }
  }, close: async () => {} }) })
  const tools = new Map<string, ToolDefinition>()
  ctx.provide('tools', { register: (tool: ToolDefinition) => { tools.set(tool.name, tool); return () => { tools.delete(tool.name) } } })
  const approval = { allowed: true, calls: 0, beforeAnswer: async () => {} }
  ctx.provide('approval', { request: async () => { approval.calls++; await approval.beforeAnswer(); return approval.allowed ? 'allowed-once' : 'denied' } })
  ctx.provide('webServer', { getOrigin: () => origin, register: (route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void }) => { routes.set(route.path, route.handler); return () => { routes.delete(route.path) } } })
  await ctx.plugin(Connectors, { requestTimeoutMs: 30_000, maxResultBytes: 4096 })
  const config: OAuth.Config = { connections: [{ id: 'fixture', title: 'Fixture connector', issuer: origin, authorizationEndpoint: `${origin}/authorize`, tokenEndpoint: `${origin}/token`, userInfoEndpoint: `${origin}/me`, revocationEndpoint: `${origin}/revoke`, apiOrigin: origin, clientId: 'fixture-client', scopes: ['read', 'write'], accountIdField: 'id', accountLabelField: 'name', reconcilePath: '/lookup', actions: [
    ...(docsAndMail ? [
      { name:'mail',description:'Local inbox sample',method:'GET' as const,path:'/fixture/mail',fields:[],scopes:['read'] },
      { name:'doc',description:'Local shared document sample',method:'GET' as const,path:'/fixture/doc',fields:[],scopes:['read'] },
    ] : []),
    { name: 'list', description: 'Read a page', method: 'GET', path: '/items', fields: ['cursor'], scopes: ['read'] },
    { name: 'write', description: 'Save once', method: 'POST', path: '/write', fields: ['text'], scopes: ['write'] },
  ] }], allowLoopbackHttp: true, requestTimeoutMs: 30_000, attemptTimeoutMs: 30_000, maxResponseBytes: 4096 }
  const fiber = await ctx.plugin(OAuth, config)
  const id = 'fixture' as ConnectorId
  const service = ctx.get('connectors'); assert(service)
  const start = async () => {
    await service.connect(id)
    let url: string | undefined
    await expect.poll(async () => { url = (await service.list())[0]?.authorization?.url; return url }).toBeDefined()
    assert(url)
    const authorization = new URL(url)
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256')
    state.challenge = authorization.searchParams.get('code_challenge') ?? ''
    const callback = new URL(authorization.searchParams.get('redirect_uri') ?? '')
    callback.searchParams.set('state', authorization.searchParams.get('state') ?? '')
    callback.searchParams.set('code', 'fixture-code')
    callback.searchParams.set('iss', origin)
    return callback
  }
  const login = async () => { const callback = await start(); expect((await fetch(callback)).status).toBe(204); await expect.poll(async () => (await service.list())[0]?.authorization?.phase).toBe('authorized'); return callback }
  const execution = { agent: {}, signal: new AbortController().signal } as ToolRunContext
  return { ctx, state, service, id, start, login, execution, tools, fiber, approval, connections, operations }
}

it('commits a new PKCE grant, rejects callback replay, pages reads and redacts returned secrets', async () => {
  const f = await fixture(); const callback = await f.login()
  expect((await fetch(callback)).status).toBe(404)
  expect(f.state.tokens).toBe(1)
  expect((await f.service.list())[0]).toMatchObject({ status: 'ready', identity: { accountId: 'test-account', scopes: ['read', 'write'] } })
  expect(await f.service.read(f.id, 'list', {})).toEqual({ value: { items: ['first'], cursor: 'next', echo: 'Bearer [redacted]' } })
  expect(await f.service.read(f.id, 'list', { cursor: 'next' })).toMatchObject({ value: { items: ['second'] } })
  expect(JSON.stringify(await f.service.list())).not.toContain('private-')
  await f.service.refresh(f.id); expect(f.state.refreshes).toBe(1)
  expect(await f.service.read(f.id, 'list', {})).toMatchObject({ value: { echo: 'Bearer [redacted]' } })
})

it('binds scheduled delivery to the selected account and refuses changed or disabled authorization', async () => {
  const f = await fixture()
  await f.login()
  const choices = await f.ctx.waterfall('schedule/requirements', () => Promise.resolve([]))
  const selected = choices[0]
  assert(selected)
  expect(selected.reference).toBe(JSON.stringify([f.id, 'test-account']))
  const resolve = () => f.ctx.waterfall('schedule/requirement', selected, () => { throw new Error('unavailable') })
  expect(await resolve()).toContain('account test-account')
  f.state.account = 'other-account'
  await f.login()
  await expect(resolve()).rejects.toMatchObject({ code: 'connectors/failed', details: { kind: 'scope' } })
  await f.service.setEnabled(f.id, false)
  await expect(resolve()).rejects.toMatchObject({ code: 'connectors/failed', details: { kind: 'disabled' } })
  expect(await f.ctx.waterfall('schedule/requirements', () => Promise.resolve([]))).toEqual([])
  expect(f.state.writes).toBe(0)
})

it('rejects a wrong state without consuming the legitimate callback and records consent refusal', async () => {
  const f = await fixture(); const callback = await f.start()
  const wrong = new URL(callback); wrong.searchParams.set('state', 'wrong')
  expect((await fetch(wrong)).status).toBe(400); expect(f.state.tokens).toBe(0)
  callback.searchParams.delete('code'); callback.searchParams.set('error', 'access_denied')
  expect((await fetch(callback)).status).toBe(204)
  await expect.poll(async () => (await f.service.list())[0]?.authorization?.phase).toBe('cancelled')
  expect((await f.service.list())[0]?.status).toBe('disconnected')
})

it('cancels pending authorization, ignores a late callback and prevents late token exchange from committing', async () => {
  const f = await fixture(); const callback = await f.start()
  await f.service.cancel(f.id); expect((await fetch(callback)).status).toBe(404)
  expect(f.state.tokens).toBe(0)
  f.state.holdToken = true; const next = await f.start(); await fetch(next); await f.state.entered.promise
  await f.service.cancel(f.id); f.state.release.resolve(undefined)
  expect(await f.ctx.credentials.readRecord(credentialKey('connector-oauth', 'fixture'))).toBeUndefined()
  expect((await f.service.list())[0]?.authorization?.phase).toBe('cancelled')
})

it('checks current scopes, expiry, enablement and revocation for direct and tool calls', async () => {
  const f = await fixture(); f.state.scope = 'read'; await f.login()
  await expect(f.service.execute(f.id, 'write', {}, f.execution)).rejects.toMatchObject({ details: { kind: 'scope' } })
  expect(f.state.writes).toBe(0)
  await f.service.setEnabled(f.id, false)
  const tool = f.tools.get('connector__fixture__list'); assert(tool)
  await expect(tool.execute({}, f.execution)).rejects.toMatchObject({ details: { kind: 'disabled' } })
  await expect(f.service.read(f.id, 'list', {})).rejects.toMatchObject({ details: { kind: 'disabled' } })
  await f.service.setEnabled(f.id, true)
  f.state.expired = true; await expect(f.service.read(f.id, 'list', {})).rejects.toMatchObject({ details: { kind: 'expired' } })
  f.state.expired = false; f.state.forbidden = true
  await expect(f.service.read(f.id, 'list', {})).rejects.toMatchObject({ details: { kind: 'scope' } })
  await f.service.revoke(f.id)
  await expect(tool.execute({}, f.execution)).rejects.toMatchObject({ details: { kind: 'revoked' } })
  await expect(f.service.read(f.id, 'list', {})).rejects.toMatchObject({ details: { kind: 'revoked' } })
  expect(f.state.revoked).toBe(2)
  expect(await f.ctx.credentials.readRecord(credentialKey('connector-oauth', 'fixture'))).toBeUndefined()
  await f.service.setEnabled(f.id, true); f.state.forbidden = false; await f.login()
  expect((await f.service.list())[0]?.status).toBe('ready')
})

it('keeps a failed revocation locally blocked until explicit retry succeeds', async () => {
  const f = await fixture(); await f.login(); f.state.failRevoke = true
  await expect(f.service.revoke(f.id)).rejects.toMatchObject({ details: { kind: 'network' } })
  expect((await f.service.list())[0]).toMatchObject({ status: 'revoked', revocationPending: true })
  await f.service.setEnabled(f.id, true)
  await expect(f.service.connect(f.id)).rejects.toMatchObject({ details: { kind: 'revoked' } })
  f.state.failRevoke = false; await f.service.revoke(f.id)
  expect((await f.service.list())[0]?.revocationPending).toBe(false)
})

it('does not repeat unknown writes after reauthorization and reconciles against the same external account', async () => {
  const f = await fixture(); await f.login()
  await expect(f.service.read(f.id, 'write', {})).rejects.toMatchObject({ details: { kind: 'approval' } })
  f.approval.allowed = false
  await expect(f.service.execute(f.id, 'write', {}, f.execution)).rejects.toMatchObject({ details: { kind: 'approval' } })
  expect(f.state.writes).toBe(0); f.approval.allowed = true; f.state.loseWrite = true
  await expect(f.service.execute(f.id, 'write', {}, f.execution)).rejects.toMatchObject({ details: { kind: 'unknown' } })
  const receipt = (await f.service.list())[0]?.pending[0]; assert(receipt)
  expect(receipt.status).toBe('unknown'); expect(f.state.writes).toBe(1)
  await f.login(); f.state.loseWrite = false
  await expect(f.service.execute(f.id, 'write', {}, f.execution)).rejects.toMatchObject({ details: { kind: 'unknown' } })
  expect(f.state.writes).toBe(1)
  f.state.account = 'different-account'; await f.login()
  await expect(f.service.reconcile(receipt.id)).rejects.toMatchObject({ details: { kind: 'scope' } })
  f.state.account = 'test-account'; await f.login()
  f.state.lookup = 'unknown'; expect(await f.service.reconcile(receipt.id)).toBe('unknown')
  f.state.lookup = 'succeeded'; expect(await f.service.reconcile(receipt.id)).toBe('succeeded')
  expect(f.state.writes).toBe(1)
  expect(await f.service.execute(f.id, 'write', {}, f.execution)).toMatchObject({ value: { saved: true } })
  expect(f.state.writes).toBe(2)
})

it('requires reauthorization after a rejected refresh and unregisters routes and tools on unload', async () => {
  const f = await fixture(); await f.login(); f.state.rejectRefresh = true
  await expect(f.service.refresh(f.id)).rejects.toMatchObject({ details: { kind: 'expired' } })
  await expect(f.service.read(f.id, 'list', {})).rejects.toMatchObject({ details: { kind: 'expired' } })
  expect((await f.service.list())[0]?.status).toBe('expired')
  const callback = await f.start(); await f.fiber.dispose()
  expect((await fetch(callback)).status).toBe(404)
  expect(f.tools.size).toBe(0)
  await expect(f.service.read(f.id, 'list', {})).rejects.toMatchObject({ details: { kind: 'unavailable' } })
})

it('rejects an account change while a write is awaiting approval', async () => {
  const f = await fixture(); await f.login()
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  onTestFinished(() => { release.resolve(undefined) })
  f.approval.beforeAnswer = async () => { entered.resolve(undefined); await release.promise }
  const write = f.service.execute(f.id, 'write', {}, f.execution)
  const rejected = expect(write).rejects.toMatchObject({ details: { kind: 'scope' } })
  await entered.promise
  f.state.account = 'replacement-account'; await f.login(); release.resolve(undefined)
  await rejected; expect(f.state.writes).toBe(0)
})

it('reads mailbox attachment metadata and versioned shared documents through configured actions', async () => {
  const f = await fixture(true)
  await f.login()
  expect((await f.service.read(f.id,'mail',{})).value).toEqual({ messages:[{ id:'mail-1',attachments:[{ name:'brief.txt',size:12 }] }] })
  expect((await f.service.read(f.id,'doc',{})).value).toEqual({ id:'doc-1',revision:'v1',text:'Review notes' })
  f.state.forbidden = true
  await expect(f.service.read(f.id,'doc',{})).rejects.toMatchObject({ details:{ kind:'scope' } })
})
