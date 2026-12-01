/** Loopback OAuth provider for rendered account management acceptance. */
import { createHash } from 'node:crypto'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import * as OAuth from '@deepseek-ai/dsh-connector-oauth'

class Writer extends LlmAdapter {
  calls = 0
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    const first = this.calls++ === 0
    yield { type: 'block-start', index: 0, blockType: first ? 'tool-call' : 'text' }
    yield { type: 'block-end', index: 0, block: first ? { type: 'tool-call', id: 'browser-write', name: 'connector__browser__write', arguments: '{}' } : { type: 'text', text: 'Write outcome needs review.' } }
    yield { type: 'finish', reason: { kind: first ? 'tool-calls' : 'stop' } }
  }
}
export const inject = ['appReady', 'webServer', 'connectors', 'credentials', 'authorization', 'agents', 'llm', 'approval', 'agentPresets']
export function apply(ctx) {
  ctx.effect(() => ctx.appReady.onReady(async () => {
    const origin = ctx.webServer.getOrigin()
    const codes = new Map()
    let generation = 0
    let rejectRefresh = false
    const register = (path, handler) => ctx.effect(() => ctx.webServer.register({ kind: 'exact', path, handler }))
    register('/fixture/authorize', (req, res) => {
      const url = new URL(req.url, origin)
      const code = `code-${codes.size}`; codes.set(code, url.searchParams.get('code_challenge'))
      const callback = new URL(url.searchParams.get('redirect_uri'))
      callback.searchParams.set('state', url.searchParams.get('state')); callback.searchParams.set('code', code); callback.searchParams.set('iss', origin)
      res.writeHead(302, { location: callback.href, 'cache-control': 'no-store' }).end()
    })
    register('/fixture/token', (req, res) => {
      void (async () => {
        const chunks = []; for await (const chunk of req) chunks.push(chunk)
        const args = new URLSearchParams(Buffer.concat(chunks).toString())
        if (args.get('grant_type') === 'refresh_token' && rejectRefresh) { res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant' })); return }
        if (args.get('grant_type') !== 'refresh_token') {
          const expected = codes.get(args.get('code')); codes.delete(args.get('code'))
          if (!expected || expected !== createHash('sha256').update(args.get('code_verifier') ?? '').digest('base64url')) { res.writeHead(400).end(); return }
        }
        generation++
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ token_type: 'Bearer', access_token: `browser-private-${generation}`, refresh_token: `browser-refresh-${generation}`, scope: 'read write', expires_in: 3600 }))
      })().catch(error => res.destroy(error))
    })
    register('/fixture/reject-refresh', (_req, res) => { rejectRefresh = true; res.writeHead(204).end() })
    register('/fixture/write', (req) => { req.socket.destroy() })
    register('/fixture/lookup', (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'succeeded' })) })
    register('/fixture/submit', (_req, res) => {
      void (async () => {
        const handle = await ctx.agents.create({ agentOptions: { provider: 'browser-connector-test', model: 'text' }, setup: agentCtx => ctx.agentPresets.mount(agentCtx, 'office').then(() => undefined) })
        try { handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Submit one fixture write.' }], source: { kind: 'user' } })); await handle.agent.whenIdle(); res.writeHead(204).end() }
        finally { await handle.dispose() }
      })().catch(error => res.destroy(error))
    })
    ctx.effect(() => ctx.llm.registerAdapter(['browser-connector-test'], new Writer()))
    ctx.on('approval/request', (request, next) => request.toolName === 'connector__browser__write' ? Promise.resolve('allowed-once') : next(), { prepend: true })
    register('/fixture/me', (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'browser-account', name: 'Quarterly reporting account with a deliberately long label for narrow windows' })) })
    register('/fixture/revoke', (_req, res) => { res.writeHead(200).end() })
    await ctx.plugin(OAuth, { connections: [{ id: 'browser', title: 'Office authorization acceptance provider', issuer: origin,
      authorizationEndpoint: `${origin}/fixture/authorize`, tokenEndpoint: `${origin}/fixture/token`, revocationEndpoint: `${origin}/fixture/revoke`, userInfoEndpoint: `${origin}/fixture/me`, apiOrigin: origin,
      clientId: 'browser-fixture', scopes: ['read', 'write'], accountIdField: 'id', accountLabelField: 'name', reconcilePath: '/fixture/lookup', actions: [{ name: 'list', description: 'List fixture records', path: '/fixture/items', method: 'GET', fields: ['cursor'], scopes: ['read'] }, { name: 'write', description: 'Write a fixture record', path: '/fixture/write', method: 'POST', fields: [], scopes: ['write'] }] }],
      allowLoopbackHttp: true, requestTimeoutMs: 30000, attemptTimeoutMs: 300000, maxResponseBytes: 4096 })
  }))
}
