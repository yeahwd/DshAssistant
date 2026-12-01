/** Expert acceptance driver mounted through the shipped Web profile. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-experts-test'
export const inject = ['appReady', 'appExit', 'llm']
const service = (ctx, key) => { const value = ctx.get(key); assert.ok(value, `Missing test service ${key}`); return value }
class Reply extends LlmAdapter {
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'EXPERT-TASK-OK' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function run(ctx, config) {
  const experts = service(ctx, 'officeExperts')
  const agents = service(ctx, 'agents')
  const presets = service(ctx, 'agentPresets')
  const tools = service(ctx, 'tools')
  const skills = service(ctx, 'skills')
  const owned = []
  const turnEntered = Promise.withResolvers()
  const turnReleased = Promise.withResolvers()
  const replay = config.fixture === undefined ? undefined : installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'expert-test', models: [{ id: 'text' }] }] })
  if (replay === undefined) ctx.effect(() => service(ctx, 'llm').registerAdapter(['expert-test'], new Reply()))
  const skillRemovers = ['alpha-skill', 'beta-skill'].map(name => skills.register({ name, description: name, content: `${name} private instructions`, source: 'expert-test' }))
  const manager = service(ctx, 'mcpManager')
  const server = fileURLToPath(new URL('../../../../../../packages/mcp/mcp-client/tests/fixture-server.ts', import.meta.url))
  const connector = manager.register('expert-connector', { transport: 'stdio', command: process.execPath, args: [server] })
  try {
    for await (const views of manager.watch(AbortSignal.timeout(20_000))) {
      const state = views.find(row => row.name === 'expert-connector')?.status
      if (state?.state === 'connected') break
      assert.notEqual(state?.state, 'failed', JSON.stringify(state))
    }
    assert.ok(manager.toolNames('expert-connector').length > 0)
    const create = async (id, preset, resume = false) => {
      const options = { agentOptions: { provider: 'expert-test', model: 'text' }, setup: agentCtx => presets.mount(agentCtx, preset).then(() => undefined) }
      const handle = await (resume ? agents.resume({ ...options, resumeSessionId: id }) : agents.create({ ...options, sessionId: id, meta: { cwd: config.workspace, agentPreset: preset } }))
      owned.push(handle)
      service(ctx, 'permissionPresets').set(handle.agent.session, 'danger-full-access')
      return handle.agent
    }
    const inspect = async agent => ({
      prompt: renderPrompt(await service(ctx, 'systemPrompt').assemble(assembleContextFor(agent))),
      tools: tools.schemas(agent).map(tool => tool.name).sort(),
      skills: (await skills.list({ scope: agent, cwd: config.workspace })).map(skill => skill.name),
    })
    const dump = async agent => {
      const session = agent.session
      const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
      await writeFile(config.log, [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n')
      await service(ctx, 'sessionPersistence').flush()
    }
    if (config.phase === 'resume') {
      const receipt = JSON.parse(await readFile(config.result, 'utf8'))
      assert.notEqual(process.pid, receipt.firstPid)
      assert.ok(!experts.list().some(row => row.id === receipt.alphaId))
      const old = await create('expert-alpha-task', receipt.oldPreset, true)
      const observed = await inspect(old)
      assert.ok(observed.prompt.includes('ALPHA {{literal}}'))
      assert.ok(!observed.prompt.includes('ALPHA UPDATED'))
      assert.ok(observed.tools.includes('write'))
      assert.deepEqual(observed.skills, ['alpha-skill'])
      old.followup(createUserMessage({ content: [{ type: 'text', text: 'Continue the saved expert task.' }], source: { kind: 'user' } }))
      await old.whenIdle()
      assert.equal(old.session.snapshotEvents().at(-1).data.reason.kind, 'completed')
      await dump(old)
      await writeFile(config.result, JSON.stringify({ ...receipt, coldResume: true, resumedOldVersion: true, oldHistoryRetained: old.session.snapshotEvents().filter(event => event.type === 'turn/end').length === 2 }))
      return
    }
    const workspace = await service(ctx, 'workspaceRegistry').create(config.workspace)
    const alphaDraft = { name: 'Alpha', instructions: 'ALPHA {{literal}}', files: true, shell: false, skills: ['alpha-skill'], connectors: [] }
    const betaDraft = { name: 'Beta', instructions: 'BETA', files: false, shell: false, skills: ['beta-skill'], connectors: ['expert-connector'] }
    const alpha = await experts.create(alphaDraft)
    const beta = await experts.create(betaDraft)
    const oldPreset = await experts.prepare(alpha.id, alpha.revision, workspace.id)
    const betaPreset = await experts.prepare(beta.id, beta.revision, workspace.id)
    const a = await create('expert-alpha-task', oldPreset)
    const b = await create('expert-beta-task', betaPreset)
    const first = await inspect(a)
    const second = await inspect(b)
    assert.ok(first.prompt.includes('ALPHA {{literal}}'))
    assert.ok(!first.prompt.includes('BETA'))
    assert.ok(second.prompt.includes('BETA'))
    assert.ok(first.tools.includes('write'))
    assert.ok(!second.tools.includes('write'))
    assert.deepEqual(first.skills, ['alpha-skill'])
    assert.deepEqual(second.skills, ['beta-skill'])
    const connectorNames = manager.toolNames('expert-connector')
    assert.ok(connectorNames.every(name => second.tools.includes(name) && !first.tools.includes(name)))
    const invoke = (agent, name, args) => tools.execute({ agent, signal: AbortSignal.timeout(20_000), calls: [{ type: 'tool-call', id: `test-${name}`, name, arguments: JSON.stringify(args) }] })
    assert.equal((await invoke(b, 'write', { file_path: 'denied.txt', content: 'bad' })).results[0].result.isError, true)
    assert.equal((await invoke(a, connectorNames[0], {})).results[0].result.isError, true)
    const add = connectorNames.find(name => name.endsWith('_add'))
    assert.ok(add)
    assert.equal((await invoke(b, add, { a: 2, b: 3 })).results[0].result.isError, false)
    await assert.rejects(presets.select(a, 'office'), error => error.code === 'agent-preset/invalid')
    a.ctx.on('agent/pre-step', async (_payload, next) => {
      turnEntered.resolve()
      await turnReleased.promise
      return next()
    })
    a.followup(createUserMessage({ content: [{ type: 'text', text: config.prompt ?? 'Use the saved Alpha role for this task.' }], source: { kind: 'user' } }))
    await turnEntered.promise
    assert.ok(a.session.snapshotEvents().some(event => event.type === 'turn/start'))
    assert.ok(!a.session.snapshotEvents().some(event => event.type === 'turn/end'))
    const updated = await experts.save(alpha.id, alpha.revision, { ...alphaDraft, instructions: 'ALPHA UPDATED', files: false, skills: [] })
    assert.deepEqual((await inspect(a)).tools, first.tools)
    assert.ok((await inspect(a)).prompt.includes('ALPHA {{literal}}'))
    const fresh = await create('expert-fresh-task', await experts.prepare(updated.id, updated.revision, workspace.id))
    assert.ok(!(await inspect(fresh)).tools.includes('write'))
    await assert.rejects(create('expert-stale-task', oldPreset), error => error.code === 'office-experts/unavailable')
    await assert.rejects(experts.save(alpha.id, alpha.revision, alphaDraft), error => error.code === 'office-experts/conflict')
    const missing = await experts.create({ ...alphaDraft, skills: ['absent-skill'], connectors: ['absent-connector'] })
    let missingDependencies
    await assert.rejects(experts.prepare(missing.id, missing.revision, workspace.id), error => {
      missingDependencies = error.details.missing
      return error.code === 'office-experts/dependencies'
    })
    await assert.rejects(create('expert-missing-task', `office-expert:${missing.id}:1`), error => error.code === 'office-experts/dependencies')
    const disabled = await experts.setEnabled(beta.id, beta.revision, false)
    await assert.rejects(experts.prepare(beta.id, disabled.revision, workspace.id), error => error.code === 'office-experts/unavailable')
    assert.deepEqual((await inspect(b)).tools, second.tools)
    await experts.remove(alpha.id, updated.revision)
    turnReleased.resolve()
    await a.whenIdle()
    assert.equal(a.session.snapshotEvents().at(-1).data.reason.kind, 'completed')
    await dump(a)
    replay?.assertConsumed()
    skillRemovers[1]()
    const beforeRequests = b.session.snapshotEvents().filter(event => event.type === 'llm/request').length
    b.followup(createUserMessage({ content: [{ type: 'text', text: 'Check the unavailable skill.' }], source: { kind: 'user' } }))
    await b.whenIdle()
    assert.equal(b.session.snapshotEvents().filter(event => event.type === 'llm/request').length, beforeRequests)
    assert.notEqual(b.session.snapshotEvents().at(-1).data.reason.kind, 'completed')
    skillRemovers.push(skills.register({ name: 'beta-skill', description: 'beta-skill', content: 'beta-skill private instructions', source: 'expert-test' }))
    connector()
    for await (const views of manager.watch(AbortSignal.timeout(20_000))) {
      if (!views.some(row => row.name === 'expert-connector' && row.status.state === 'connected')) break
    }
    assert.deepEqual(manager.toolNames('expert-connector'), [])
    assert.equal((await invoke(b, add, { a: 2, b: 3 })).results[0].result.isError, true)
    b.followup(createUserMessage({ content: [{ type: 'text', text: 'Check the unavailable connection.' }], source: { kind: 'user' } }))
    await b.whenIdle()
    assert.equal(b.session.snapshotEvents().filter(event => event.type === 'llm/request').length, beforeRequests)
    assert.notEqual(b.session.snapshotEvents().at(-1).data.reason.kind, 'completed')
    assert.equal(await readFile(join(config.workspace, 'keep.txt'), 'utf8'), 'Keep this user file.\n')
    await writeFile(config.result, JSON.stringify({ firstPid: process.pid, alphaId: alpha.id, oldPreset,
      independentInstructions: true, independentTools: true, independentSkills: true, connectorCallsScoped: true,
      runtimeDependencyLossStopsBeforeModel: true, editDuringActiveTurn: true, versionsPinned: true, staleEditRejected: true, oldVersionNewStartRejected: true, disabledNewStartRejected: true,
      missingDependencies, deletedExpertTaskContinues: true, userFileRetained: true }))
  } finally {
    turnReleased.resolve()
    for (const handle of owned) handle.agent.cancel({ kind: 'user' })
    await Promise.all(owned.map(handle => handle.agent.whenIdle()))
    for (const handle of owned.reverse()) await handle.dispose()
    await connector()
    for (const remove of skillRemovers) remove()
  }
  if (config.mode === 'bundle' && config.phase !== 'resume') {
    const before = experts.list()
    const receipt = JSON.parse(await readFile(config.result, 'utf8'))
    assert.equal((await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-office-app', false)).application, 'applied')
    assert.equal(ctx.get('officeExperts'), undefined)
    assert.equal((await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-office-app', true)).application, 'applied')
    assert.deepEqual(service(ctx, 'officeExperts').list(), before)
    assert.equal((await service(ctx, 'agentPresets').resolve(receipt.oldPreset)).broken, undefined)
    await writeFile(config.result, JSON.stringify({ ...receipt, unloadReloadRetainsVersions: true }))
  }
}

export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
