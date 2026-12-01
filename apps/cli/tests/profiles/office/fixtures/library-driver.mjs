/** Library acceptance through the shipped office profile and actual agent tool loop. */
import assert from 'node:assert/strict'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-library-test'
export const inject = ['appReady', 'appExit', 'llm']
const service = (ctx, key) => { const value = ctx.get(key); assert.ok(value, `Missing test service ${key}`); return value }
class Reply extends LlmAdapter {
  constructor(citation) { super(); this.citation = citation; this.step = 0 }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    this.step++
    if (this.step <= 2) {
      const name = this.step === 1 ? 'search_library' : 'read_library_source'
      const args = this.step === 1 ? { query: 'Copper' } : { sourceId: this.citation.sourceId, version: this.citation.version, line: 2 }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `library-call-${this.step}`, name, arguments: JSON.stringify(args) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Copper delivery is Friday. Source: delivery.md, line 2.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
async function run(ctx, config) {
  const library = service(ctx, 'library'), registry = service(ctx, 'workspaceRegistry'), signal = new AbortController().signal
  const file = join(config.workspace, 'delivery.md')
  if (config.phase === 'resume') {
    const receipt = JSON.parse(await readFile(config.result, 'utf8'))
    assert.notEqual(receipt.firstPid, process.pid)
    const result = await library.search(receipt.workspaceA, 'Copper', signal)
    assert.equal(result.hits[0].source.id, receipt.sourceId)
    assert.equal(result.hits[0].text, 'Copper delivery is Monday.')
    assert.equal((await readFile(file, 'utf8')).split('\n')[1], result.hits[0].text)
    const stored = await service(ctx, 'sessionPersistence').open('library-task-a', 'read', { signal })
    try {
      const historical = (await stored.read()).events.filter(event => event.type === 'tool/result')
      assert.equal(historical.length, 2)
      for (const event of historical) {
        assert.equal(event.data.message.isError, false)
        assert.ok(JSON.stringify(event.data.message.content).includes('Copper delivery is Friday.'))
        assert.ok(JSON.stringify(event.data.message.content).includes(receipt.sourceId))
      }
    } finally { await stored.close() }
    await writeFile(config.result, JSON.stringify({ ...receipt, coldResume: true, historyRetained: true }))
    return
  }
  const workspace = await registry.create(config.workspace)
  await writeFile(file, '# Delivery\nCopper delivery is Friday.\n')
  const source = await library.importFile(workspace.id, 'delivery.md', 'Planning', signal)
  assert.equal(source.state, 'indexed')
  const hit = (await library.search(workspace.id, 'Copper', signal)).hits[0]
  let replay
  if (config.fixture) {
    const hydrated = join(config.home, 'library-replay.jsonl')
    await writeFile(hydrated, (await readFile(config.fixture, 'utf8')).split('{{source:1}}').join(source.id).split('{{workspace:1}}').join(workspace.id))
    replay = installLlmReplay(ctx, { file: hydrated, providers: [{ id: 'library-test', models: [{ id: 'text' }] }] })
  } else if (!config.live) ctx.effect(() => ctx.llm.registerAdapter(['library-test'], new Reply(hit.citation)))
  const handle = await service(ctx, 'agents').create({ sessionId: 'library-task-a', meta: { cwd: workspace.path, agentPreset: 'office' },
    agentOptions: config.live ? { provider: 'minimax-cn', model: 'MiniMax-M3' } : { provider: 'library-test', model: 'text' },
    setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined) })
  try {
    const agent = handle.agent
    await workspace.attachSession(agent.session.id)
    const selectedTools = await service(ctx, 'tools').resolve({ agent, signal,
      modelSelection: config.live ? { provider: 'minimax-cn', model: 'MiniMax-M3' } : { provider: 'library-test', model: 'text' } })
    try {
      await workspace.detachSession(agent.session.id)
      const denied = await service(ctx, 'tools').execute({ agent, signal, toolSet: selectedTools,
        calls: [{ type: 'tool-call', id: 'revoked-library-read', name: 'search_library', arguments: JSON.stringify({ query: 'Copper' }) }] })
      assert.equal(denied.results[0].result.isError, true)
    } finally { selectedTools.dispose(); await workspace.attachSession(agent.session.id) }
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: config.prompt ?? 'Use search_library with keyword Copper, then read_library_source to verify its citation. State the delivery day and cite the file path and exact line. Use only these two tools and the returned source.' }] }))
    await agent.whenIdle()
    const events = agent.session.snapshotEvents()
    assert.equal(events.filter(e => e.type === 'turn/end').at(-1).data.reason.kind, 'completed')
    const calls = events.filter(e => e.type === 'tool/call').map(e => e.data)
    assert.ok(JSON.stringify(calls).includes('search_library'))
    assert.ok(JSON.stringify(calls).includes('read_library_source'))
    const results = events.filter(e => e.type === 'tool/result')
    assert.ok(results.length >= 2)
    for (const result of results) assert.equal(result.data.message.isError, false)
    const answer = events.filter(e => e.type === 'assistant/message').at(-1).data.message.content.filter(b => b.type === 'text').map(b => b.text).join(' ')
    assert.match(answer, /Friday|星期五|周五/u); assert.match(answer, /delivery\.md/u); assert.match(answer, /2/u)
    const header = sessionFormatCatalog.encodeCurrentHeader({ ...agent.session.header, delegationDepth: agent.session.header.delegationDepth ?? 0 }, agent.session.inheritedEventCount)
    await writeFile(config.log, [header, ...events.map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n')
    await service(ctx, 'sessionPersistence').flush()
    replay?.assertConsumed()
    await writeFile(file, '# Delivery\nCopper delivery is Monday.\n')
    await assert.rejects(library.resolve(workspace.id, hit.citation, signal), error => error.code === 'library/changed')
    assert.equal((await library.search(workspace.id, 'Friday', signal)).hits.length, 0)
    await rm(file)
    assert.equal((await library.search(workspace.id, 'Copper', signal)).incomplete[0].issue, 'missing')
    await writeFile(file, '# Delivery\nCopper delivery is Monday.\n')
    const reclassified = await library.importFile(workspace.id, 'delivery.md', 'Delivery', signal)
    assert.equal(reclassified.id, source.id)
    await writeFile(join(config.workspace, 'bad.json'), '{')
    assert.equal((await library.importFile(workspace.id, 'bad.json', '', signal)).issue, 'invalid')
    const bad = (await library.list(workspace.id, signal)).find(row => row.path === 'bad.json')
    await library.delete(workspace.id, bad.id, signal)
    await rm(join(config.workspace, 'bad.json'))
    const receipt = { firstPid: process.pid, workspaceA: workspace.id, sourceId: source.id, answer,
      import: true, citations: true, executionDeniedAfterDetach: true, changedRejected: true, deletedExcluded: true, corruptReported: true, category: true,
      sourceVerified: (await readFile(file, 'utf8')).includes('Monday'), userFileRetained: await readFile(join(config.workspace, 'keep.txt'), 'utf8') === 'Keep this user file.\n' }
    await handle.dispose()
    if (config.mode === 'bundle') {
      assert.equal((await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-office-app', false)).application, 'applied')
      assert.equal(ctx.get('library'), undefined)
      assert.equal((await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-office-app', true)).application, 'applied')
      assert.equal((await service(ctx, 'library').search(workspace.id, 'Monday', signal)).hits[0].source.id, source.id)
      receipt.unloadReload = true
    }
    await writeFile(config.result, JSON.stringify(receipt))
  } finally { handle.agent.cancel({ kind: 'user' }); await handle.agent.whenIdle(); await handle.dispose() }
}
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
