/** Connection admission and durable write uncertainty through the shipped office profile. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { connectorFailure } from '@deepseek-ai/dsh-connector'

export const inject = ['appReady', 'appExit', 'llm']
const service = (ctx, key) => { const value = ctx.get(key); assert.ok(value, `Missing test service ${key}`); return value }
class Reply extends LlmAdapter {
  count = 0
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    const step = this.count++
    const block = step < 2 ? { type: 'tool-call', id: `connection-call-${step}`, name: `connector__fixture__${step === 0 ? 'read' : 'write'}`, arguments: '{}' }
      : { type: 'text', text: 'The read completed. The write outcome is unknown; check it before trying another write.' }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: step < 2 ? 'tool-calls' : 'stop' } }
  }
}
async function run(ctx, config) {
  const connections = service(ctx, 'connectors')
  let writes = 0
  const key = credentialKey('connector-test', 'fixture')
  const record = { kind: 'grant', payload: { token: 'fixture-private-token', account: 'fixture-account', scopes: ['read', 'write'] } }
  const dispose = connections.register({ id: 'fixture', title: 'Acceptance connection', credentialKey: key,
    actions: ['read', 'write'].map(name => ({ name, description: `${name === 'read' ? 'Read' : 'Write'} a fixture item`, write: name === 'write', scopes: [name], parameters: { type: 'object', properties: {}, additionalProperties: false }, parse: input => input })),
    authorize: session => session.commit(record).then(() => undefined),
    identity: current => current === undefined ? undefined : { accountId: current.payload.account, label: 'Fixture account', scopes: current.payload.scopes },
    secrets: current => [current.payload.token], refresh: async current => current, revoke: async () => {},
    execute: async action => { if (action === 'write') { writes++; throw connectorFailure('network') }; return { text: 'Read complete', echo: record.payload.token } },
    reconcile: async () => 'succeeded',
  })
  try {
    if (config.governed) {
      await assert.rejects(connections.read('fixture', 'read', {}), /scope/iu)
      const adapter = new Reply()
      const unregister = ctx.llm.registerAdapter(['connector-test'], adapter)
      try {
        const chunks = await Array.fromAsync(ctx.llm.stream({ provider: 'connector-test', model: 'test', messages: [] }))
        const end = chunks.at(-1)
        assert.equal(end.reason.failure.message, 'Organization policy denied this model request')
        assert.equal(adapter.count, 0)
      } finally { unregister() }
      await writeFile(config.result, JSON.stringify({ modelRefused: true, connectorRefused: true }))
      return
    }
    if (config.phase === 'resume') {
      const receipt = JSON.parse(await readFile(config.result, 'utf8')); assert.notEqual(receipt.firstPid, process.pid)
      const row = (await connections.list()).find(row => row.id === 'fixture')
      assert.equal(row.status, 'disabled'); assert.equal(row.pending.length, 1)
      await assert.rejects(connections.read('fixture', 'read', {}), error => error.details?.kind === 'disabled')
      await connections.setEnabled('fixture', true)
      assert.equal(await connections.reconcile(row.pending[0].id), 'succeeded'); assert.equal(writes, 0)
      await connections.revoke('fixture')
      await assert.rejects(connections.read('fixture', 'read', {}), error => error.details?.kind === 'revoked')
      await writeFile(config.result, JSON.stringify({ ...receipt, coldRestart: true, persistedEnablement: true, reconciledWithoutWrite: true, revoked: true }))
      return
    }
    await connections.connect('fixture')
    await new Promise((resolve, reject) => {
      const stop = ctx.on('connectors/changed', async () => { const row = (await connections.list()).find(row => row.id === 'fixture'); if (row?.authorization?.phase === 'authorized') { stop(); resolve() } else if (row?.authorization?.phase === 'failed') { stop(); reject(new Error('Fixture authorization failed')) } })
    })
    const experts = service(ctx, 'officeExperts')
    assert.ok((await experts.catalog()).connectors.some(row => row.name === 'connector:fixture' && row.connected))
    const replay = config.fixture === undefined ? undefined : installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'connector-test', models: [{ id: 'text' }] }] })
    if (replay === undefined) ctx.effect(() => service(ctx, 'llm').registerAdapter(['connector-test'], new Reply()))
    const approval = ctx.on('approval/request', (request, next) => request.toolName === 'connector__fixture__write' ? Promise.resolve('allowed-once') : next(), { prepend: true })
    const handle = await service(ctx, 'agents').create({ sessionId: 'connector-task', meta: { cwd: config.workspace, agentPreset: 'office' }, agentOptions: { provider: 'connector-test', model: 'text' }, setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined) })
    try {
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: config.prompt ?? 'Read a fixture item and submit one write. If its result is unknown, stop and report it.' }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      const session = handle.agent.session
      assert.equal(session.snapshotEvents().at(-1).data.reason.kind, 'completed')
      const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
      const log = [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n'
      assert.ok(log.includes('[redacted]')); assert.ok(!log.includes(record.payload.token)); assert.equal(writes, 1)
      await writeFile(config.log, log); await service(ctx, 'sessionPersistence').flush(); replay?.assertConsumed()
    } finally { approval(); await handle.dispose() }
    const row = (await connections.list()).find(row => row.id === 'fixture'); assert.equal(row.pending.length, 1)
    await connections.setEnabled('fixture', false)
    await writeFile(config.result, JSON.stringify({ firstPid: process.pid, tokensExcluded: true, modelRead: true, unknownWriteBlocked: true, expertCatalog: true }))
  } finally { await dispose() }
}
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => { void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) }) }))
}
