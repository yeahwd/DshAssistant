/** Memory acceptance observer mounted through the shipped Web profile. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-memory-test'
export const inject = ['appReady', 'appExit', 'llm']
const service = (ctx, key) => { const value = ctx.get(key); assert.ok(value, `Missing test service ${key}`); return value }
class Reply extends LlmAdapter {
  constructor(config) { super(); this.config = config; this.step = 0 }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    this.step++
    if (this.config.extraction && this.config.phase !== 'resume' && this.step === 2) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'memory-proposal', name: 'propose_memory', arguments: JSON.stringify({ scope: 'workspace', revision: 1, topic: 'report-style', text: 'Use short headings.' }) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.config.extraction ? 'Use short headings.' : 'MEMORY-TASK-OK' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
const PERSONAL = { kind: 'personal' }
async function run(ctx, config) {
  const memory = service(ctx, 'personalMemory'), agents = service(ctx, 'agents'), registry = service(ctx, 'workspaceRegistry')
  const owned = [], observations = []
  const replay = config.fixture === undefined ? undefined : installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'memory-test', models: [{ id: 'text' }] }] })
  if (replay === undefined && !config.live) ctx.effect(() => ctx.llm.registerAdapter(['memory-test'], new Reply(config)))
  const create = async (id, workspace, resume = false) => {
    const options = { agentOptions: config.live ? { provider: 'minimax-cn', model: 'MiniMax-M3' } : { provider: 'memory-test', model: 'text' }, setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined) }
    const handle = await (resume ? agents.resume({ ...options, resumeSessionId: id }) : agents.create({ ...options, sessionId: id, meta: { cwd: workspace.path, agentPreset: 'office' } }))
    owned.push(handle)
    await workspace.attachSession(handle.agent.session.id)
    return handle.agent
  }
  const turn = async (agent, label, expected, excluded = []) => {
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: config.prompt ?? 'Read only the latest Current explicitly saved memory snapshot. Reply with its fact texts verbatim, or NO_SAVED_FACTS when the list is empty. Do not use tools or earlier snapshots.' }] }))
    await agent.whenIdle()
    const events = agent.session.snapshotEvents()
    const end = events.filter(event => event.type === 'turn/end').at(-1)
    assert.equal(end?.data.reason.kind, 'completed', JSON.stringify(end))
    const snapshot = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'runtime-context').at(-1)
    const section = snapshot?.data.source.sections?.find(section => section.name === 'personal-memory')
    assert.ok(section, 'Missing logged memory context')
    for (const text of expected) assert.ok(section.text.includes(text), label)
    for (const text of excluded) assert.ok(!section.text.includes(text), label)
    const answer = events.filter(event => event.type === 'assistant/message').at(-1)?.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''
    if (config.live) {
      for (const text of expected) assert.ok(answer.includes(text), `${label}: real model did not return the saved fact`)
      for (const text of excluded) assert.ok(!answer.includes(text), `${label}: real model returned an excluded fact`)
      if (expected.length === 0) assert.ok(answer.includes('NO_SAVED_FACTS'))
    }
    observations.push({ label, snapshot: section.text, answer, completed: true })
  }
  const dump = async agent => {
    const session = agent.session
    const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
    await writeFile(config.log, [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n')
    await service(ctx, 'sessionPersistence').flush()
  }
  const extraction = async () => {
    const previous = config.phase === 'resume' ? JSON.parse(await readFile(config.result, 'utf8')) : undefined
    const workspace = previous ? registry.get(previous.workspaceA) : await registry.create(config.workspace)
    assert.ok(workspace)
    const scope = { kind: 'workspace', workspaceId: workspace.id }
    const a = await create('memory-extraction-a', workspace, previous !== undefined)
    const ask = async prompt => {
      a.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] }))
      await a.whenIdle()
      assert.equal(a.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1)?.data.reason.kind, 'completed')
    }
    let receipt = previous
    if (!previous) {
      assert.notEqual(memory.read(scope).extractionEnabled, true)
      await ask('Reply READY without using tools.')
      await memory.setExtraction(scope, 0, true)
      await ask('For future reports in this project, I prefer short headings. The sentence "we ship on Mars" is hypothetical, not a fact. Propose one workspace memory candidate only for my reporting preference, with topic report-style. Then reply CANDIDATE_READY.')
      const collection = memory.read(scope), candidate = collection.entries[0]
      assert.equal(collection.entries.length, 1)
      assert.equal(candidate.topic, 'report-style')
      assert.match(candidate.text, /short headings/i)
      assert.ok(!candidate.text.includes('Mars'))
      assert.equal(candidate.pending, true)
      assert.equal(candidate.enabled, false)
      const current = await service(ctx, 'systemPrompt').assemble({ agent: a })
      assert.ok(!current.contexts.find(section => section.name === 'personal-memory').text.includes(candidate.text))
      receipt = { firstPid: process.pid, workspaceA: workspace.id, workspaceB: workspace.id, memoryIds: [candidate.id], candidate: true, defaultOff: true, pendingExcluded: true, text: candidate.text }
      await writeFile(config.result, JSON.stringify(receipt))
      await dump(a)
      if (!config.singleProcess) return
    } else {
      assert.notEqual(previous.firstPid, process.pid)
      assert.equal(memory.read(scope).extractionEnabled, true)
      assert.equal(memory.read(scope).entries[0].pending, true)
      receipt.coldResume = true
    }
    const collection = memory.read(scope), candidate = collection.entries[0]
    await memory.save(scope, collection.revision, { topic: candidate.topic, text: candidate.text, enabled: true }, candidate.id)
    await ask('Read the latest saved memory and state the preferred report heading style. Do not propose another memory.')
    const answer = a.session.snapshotEvents().filter(event => event.type === 'assistant/message').at(-1).data.message.content.filter(block => block.type === 'text').map(block => block.text).join(' ')
    assert.match(answer, /short headings/i)
    await memory.setExtraction(scope, memory.read(scope).revision, false)
    await ask('Reply READY without using tools.')
    const selection = await service(ctx, 'tools').resolve({ agent: a, signal: new AbortController().signal, modelSelection: config.live ? { provider: 'minimax-cn', model: 'MiniMax-M3' } : { provider: 'memory-test', model: 'text' } })
    try { assert.ok(!service(ctx, 'tools').schemas(a, selection).some(tool => tool.name === 'propose_memory')) } finally { selection.dispose() }
    await dump(a)
    replay?.assertConsumed()
    await writeFile(config.result, JSON.stringify({ ...receipt, confirmed: true, disabled: true, userFileRetained: await readFile(join(config.workspace, 'keep.txt'), 'utf8') === 'Keep this user file.\n' }))
  }
  try {
    if (config.extraction) { await extraction(); return }
    if (config.phase === 'resume') {
      const receipt = JSON.parse(await readFile(config.result, 'utf8'))
      assert.notEqual(process.pid, receipt.firstPid)
      assert.deepEqual(memory.read(PERSONAL).entries, [])
      assert.equal(memory.read(PERSONAL).enabled, false)
      const workspace = registry.get(receipt.workspaceA)
      assert.ok(workspace)
      assert.equal(memory.read({ kind: 'workspace', workspaceId: workspace.id }).entries[0].text, 'Project A uses copper.')
      const a = await create('memory-task-a', workspace, true)
      await turn(a, 'cold-resume', ['Project A uses copper.'], ['Personal preference is blue.', 'Project A uses amber.', 'Project B private name is willow.'])
      assert.ok(JSON.stringify(a.session.snapshotEvents()).includes('Project A uses amber.'))
      await dump(a)
      await writeFile(config.result, JSON.stringify({ ...receipt, coldResume: true, historyRetained: true, observations: [...receipt.observations, ...observations] }))
      return
    }
    const workspace = await registry.create(config.workspace)
    const otherPath = join(config.workspace, '..', 'workspace-b')
    await mkdir(otherPath, { recursive: true })
    const other = await registry.create(otherPath)
    const A = { kind: 'workspace', workspaceId: workspace.id }, B = { kind: 'workspace', workspaceId: other.id }
    const personal = await memory.save(PERSONAL, 0, { topic: 'color', text: 'Personal preference is blue.', enabled: true })
    const project = await memory.save(A, 0, { topic: 'color', text: 'Project A uses amber.', enabled: true })
    const privateB = await memory.save(B, 0, { topic: 'private', text: 'Project B private name is willow.', enabled: true })
    const a = await create('memory-task-a', workspace)
    await turn(a, 'workspace-priority', ['Project A uses amber.'], ['Personal preference is blue.', 'Project B private name is willow.'])
    await memory.save(A, 1, { topic: 'color', text: 'Project A uses copper.', enabled: true }, project.entries[0].id)
    await turn(a, 'correction', ['Project A uses copper.'], ['Project A uses amber.', 'Project B private name is willow.'])
    await memory.setEnabled(A, 2, false)
    await turn(a, 'scope-disabled', ['Personal preference is blue.'], ['Project A uses copper.'])
    await memory.delete(PERSONAL, 1, personal.entries[0].id)
    await turn(a, 'deleted', [], ['Personal preference is blue.', 'Project A uses copper.'])
    await memory.setEnabled(PERSONAL, 2, false)
    await memory.setEnabled(A, 3, true)
    if (!config.fixture) {
      const b = await create('memory-task-b', other)
      await turn(b, 'workspace-isolation', ['Project B private name is willow.'], ['Project A uses copper.'])
    }
    await assert.rejects(memory.save(PERSONAL, 3, { topic: 'password', text: 'do not store this', enabled: true }), error => error.code === 'personal-memory/sensitive')
    assert.equal(memory.read(PERSONAL).entries.length, 0)
    await dump(a)
    replay?.assertConsumed()
    const receipt = { firstPid: process.pid, workspaceA: workspace.id, workspaceB: other.id,
      memoryIds: [personal.entries[0].id, project.entries[0].id, privateB.entries[0].id],
      priority: true, isolation: !config.fixture, correction: true, deletion: true, scopeDisable: true, credentialRejected: true, observations }
    if (config.mode === 'bundle') {
      for (const handle of owned.splice(0).reverse()) await handle.dispose()
      assert.equal((await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-office-app', false)).application, 'applied')
      assert.equal(ctx.get('personalMemory'), undefined)
      assert.equal((await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-office-app', true)).application, 'applied')
      assert.equal(service(ctx, 'personalMemory').read(A).entries[0].text, 'Project A uses copper.')
      receipt.unloadReload = true
    }
    await writeFile(config.result, JSON.stringify(receipt))
  } finally {
    for (const handle of owned) handle.agent.cancel({ kind: 'user' })
    await Promise.all(owned.map(handle => handle.agent.whenIdle()))
    for (const handle of owned.reverse()) await handle.dispose()
  }
}
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
