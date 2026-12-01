/** Feishu read tools through a real Office Session and local external HTTP fixture. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { writeFile } from 'node:fs/promises'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import * as Feishu from '@deepseek-ai/dsh-connector-feishu'

export const inject = ['appReady', 'appExit', 'llm']
const service = (ctx, key) => { const value = ctx.get(key); assert.ok(value, `Missing test service ${key}`); return value }
const calls = [
  ['calendar', 'list_events', { resourceId: 'test-calendar', pageSize: 50 }],
  ['documents', 'read_document', { resourceId: 'test-document' }],
  ['messaging', 'list_messages', { resourceId: 'test-chat', pageSize: 10 }],
]
class Reply extends LlmAdapter {
  count = 0
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    const step = this.count++; const call = calls[step]
    const block = call === undefined ? { type: 'text', text: 'Read the test calendar, document and group messages. No external changes were requested.' }
      : { type: 'tool-call', id: `feishu-call-${step}`, name: `connector__${call[0]}__${call[1]}`, arguments: JSON.stringify(call[2]) }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: call === undefined ? 'stop' : 'tool-calls' } }
  }
}
async function run(ctx, config) {
  const requests = []
  const server = createServer((req, res) => {
    requests.push(req.url)
    if (req.method !== 'GET' || req.headers.authorization !== 'Bearer fixture-feishu-private') { res.writeHead(403).end(); return }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 0, data: { text: 'Fixture resource', echo: 'fixture-feishu-private' } }))
  })
  let fiber
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening')
    const address = server.address(); assert.ok(address && typeof address !== 'string')
    const origin = `http://127.0.0.1:${address.port}`
    const connections = calls.map(([family, , args]) => ({ id: family, title: `Feishu ${family}`, family, clientId: 'fixture-app', clientSecretRef: 'FEISHU_TEST_SECRET', resourceIds: [args.resourceId], allowWrites: false }))
    fiber = ctx.plugin(Feishu, { connections, issuer: 'https://accounts.feishu.cn', authorizationEndpoint: `${origin}/authorize`, tokenEndpoint: `${origin}/token`, userInfoEndpoint: `${origin}/me`, revocationEndpoint: `${origin}/revoke`, apiOrigin: origin, allowLoopbackHttp: true, requestTimeoutMs: 30_000, attemptTimeoutMs: 30_000, maxResponseBytes: 4096 })
    await fiber
    for (const connection of connections) await service(ctx, 'credentials').modifyRecord(credentialKey('connector-feishu', connection.id), async () => ({ kind: 'grant', payload: { version: 1, clientId: 'fixture-app', issuer: 'https://accounts.feishu.cn', accessToken: 'fixture-feishu-private', accountId: 'fixture-tenant:fixture-user', label: 'Fixture user', scopes: ['calendar:calendar.event:read', 'docx:document:readonly', 'im:message:readonly', 'im:message.group_msg:get_as_user'], expiresAt: Date.now() + 3600000 } }))
    const replay = config.fixture === undefined ? undefined : installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'feishu-test', models: [{ id: 'text' }] }] })
    if (replay === undefined) ctx.effect(() => service(ctx, 'llm').registerAdapter(['feishu-test'], new Reply()))
    const handle = await service(ctx, 'agents').create({ sessionId: 'feishu-task', meta: { cwd: config.workspace, agentPreset: 'office' }, agentOptions: { provider: 'feishu-test', model: 'text' }, setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined) })
    try {
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: config.prompt ?? 'Read the allowed test calendar, document and group messages.' }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      const session = handle.agent.session
      assert.equal(session.snapshotEvents().at(-1).data.reason.kind, 'completed')
      assert.deepEqual(requests, ['/open-apis/calendar/v4/calendars/test-calendar/events?page_size=50', '/open-apis/docx/v1/documents/test-document/raw_content', '/open-apis/im/v1/messages?container_id_type=chat&container_id=test-chat&page_size=10'])
      const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
      const log = [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n'
      assert.ok(log.includes('[redacted]')); assert.ok(!log.includes('fixture-feishu-private'))
      await writeFile(config.log, log); await service(ctx, 'sessionPersistence').flush(); replay?.assertConsumed()
      await writeFile(config.result, JSON.stringify({ familyReads: 3, externalRequests: requests.length, tokensExcluded: true, writes: 0 }))
    } finally { await handle.dispose() }
  } finally {
    await fiber?.dispose()
    server.closeAllConnections()
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => { void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) }) }))
}
