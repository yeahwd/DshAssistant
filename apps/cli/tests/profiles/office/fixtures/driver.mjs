/** Test-only observer and task driver mounted by the public dsh Web launcher. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile, watch, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-profile-test'
// Preset registry configuration can reload while the fixture observes bundle changes.
export const inject = ['appReady', 'appExit', 'llm']

class ScriptedModel extends LlmAdapter {
  count = 0
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    const first = this.count++ === 0
    yield { type: 'block-start', index: 0, blockType: first ? 'tool-call' : 'text' }
    yield { type: 'block-end', index: 0, block: first
      ? { type: 'tool-call', id: 'office-write', name: 'write', arguments: JSON.stringify({ file_path: 'office-result.txt', content: 'S02-OFFICE-OK\n' }) }
      : { type: 'text', text: 'S02-OFFICE-DONE' } }
    yield { type: 'finish', reason: { kind: first ? 'tool-calls' : 'stop' } }
  }
}

function service(ctx, key) {
  const value = ctx.get(key)
  assert.ok(value, `Missing test service ${key}`)
  return value
}

async function digestDirectory(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const result = {}
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      for (const [name, hash] of Object.entries(await digestDirectory(path))) result[`${entry.name}/${name}`] = hash
    } else if (entry.isFile()) {
      result[entry.name] = createHash('sha256').update(await readFile(path)).digest('hex')
    }
  }
  return result
}

async function run(ctx, config) {
  const officePackage = '@deepseek-ai/dsh-office-app'
  const roster = async () => (await service(ctx, 'agentPresets').list()).map(preset => preset.id).sort()
  const before = await roster()
  const initialDefault = service(ctx, 'agentPresets').defaultId
  if (config.mode === 'ordinary') {
    assert.ok(!before.includes('office'))
    assert.equal(initialDefault, 'standard')
    await writeFile(config.result, JSON.stringify({ before, initialDefault }))
    return
  }
  if (config.mode === 'lifecycle') {
    assert.ok(!before.includes('office'))
    assert.equal(initialDefault, 'standard')
    const enabled = await service(ctx, 'pluginManager').setBundleEnabled(officePackage, true)
    assert.equal(enabled.application, 'applied')
  }
  assert.ok((await roster()).includes('office'))
  assert.equal(service(ctx, 'agentPresets').defaultId, 'office')
  let replay
  if (config.fixture !== undefined) {
    replay = installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'office-test', models: [{ id: 'scripted' }] }] })
  } else if (!config.live) {
    ctx.effect(() => service(ctx, 'llm').registerAdapter(['office-test'], new ScriptedModel()))
  }
  const handle = await service(ctx, 'agents').create({
    sessionId: 'office-profile-task',
    meta: { cwd: config.workspace, agentPreset: 'office' },
    agentOptions: { provider: config.live ? 'minimax-cn' : 'office-test', model: config.live ? 'MiniMax-M3' : 'scripted' },
    setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined),
  })
  try {
    const catalog = await service(ctx, 'skills').list({ scope: handle.agent, cwd: config.workspace })
    for (const name of ['office-docx', 'office-xlsx', 'office-pptx', 'office-render', 'office-recalculate']) {
      assert.ok(catalog.some(skill => skill.name === name), `Missing bundled skill ${name}`)
    }
    service(ctx, 'permissionPresets').set(handle.agent.session, 'danger-full-access')
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: config.prompt }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
    const session = handle.agent.session
    assert.equal(session.snapshotEvents().at(-1)?.type, 'turn/end')
    assert.equal(session.snapshotEvents().at(-1)?.data.reason.kind, 'completed', JSON.stringify(session.snapshotEvents().at(-1)?.data.reason))
    assert.equal(await readFile(join(config.workspace, 'office-result.txt'), 'utf8'), 'S02-OFFICE-OK\n')
    assert.equal(await readFile(join(config.workspace, 'keep.txt'), 'utf8'), 'Keep this user file.\n')
    const system = session.deriveMessages().filter(message => message.role === 'system')
      .flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
    assert.ok(system.includes('You are an office assistant powered by the'))
    const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
    const records = session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))
    await writeFile(config.log, [header, ...records].map(record => JSON.stringify(record)).join('\n') + '\n')
    await service(ctx, 'sessionPersistence').flush()
    replay?.assertConsumed()
    if (config.nativeEvidence !== undefined) {
      const path = await realpath(join(config.workspace, 'office-result.txt'))
      const controller = service(ctx, 'sessionController')
      const signal = AbortSignal.timeout(60_000)
      const applications = await controller.workspacePathApplications({ path }, signal)
      const application = applications.find(app => app.id === 'com.apple.TextEdit' || app.name === 'TextEdit' || app.name === '文本编辑')
      assert.ok(application, `TextEdit is not registered: ${JSON.stringify(applications.map(({ id, name }) => ({ id, name })))}`)
      const changes = watch(config.nativeEvidence, { signal })
      try {
        await controller.openWorkspacePath({ path, application: application.id }, signal)
        await writeFile(join(config.nativeEvidence, 'native-ready.json'), JSON.stringify({ path, application }))
        for await (const change of changes) {
          if (change.filename !== 'native-observed.json') continue
          const observed = JSON.parse(await readFile(join(config.nativeEvidence, change.filename), 'utf8'))
          assert.equal(observed.path, path)
          assert.equal(observed.text, 'S02-OFFICE-OK')
          assert.equal(observed.closed, true)
          break
        }
      } finally { await changes.return() }
    }
  } finally {
    await handle.dispose()
  }
  const saved = await digestDirectory(join(config.home, 'sessions'))
  assert.ok(Object.keys(saved).length > 0)
  let after = await roster()
  if (config.mode === 'lifecycle') {
    const disabled = await service(ctx, 'pluginManager').setBundleEnabled(officePackage, false)
    assert.equal(disabled.application, 'applied')
    after = await roster()
    assert.ok(!after.includes('office'))
    assert.equal(service(ctx, 'agentPresets').defaultId, 'standard')
    assert.deepEqual(await digestDirectory(join(config.home, 'sessions')), saved)
    assert.ok(await service(ctx, 'sessionPersistence').stat('office-profile-task'))
    assert.equal(await readFile(join(config.workspace, 'office-result.txt'), 'utf8'), 'S02-OFFICE-OK\n')
  }
  await writeFile(config.result, JSON.stringify({ before, initialDefault, after, finalDefault: service(ctx, 'agentPresets').defaultId,
    provider: config.live ? 'minimax-cn' : 'office-test', model: config.live ? 'MiniMax-M3' : 'scripted',
    taskCompleted: true, artifact: 'S02-OFFICE-OK\n', originalFilePreserved: true,
    persistedSessionFiles: Object.keys(saved).length, ...(config.mode === 'lifecycle' ? { dataPreservedAfterDisable: true } : {}) }))
}

/** Attach the observer after the profile is ready and use its supported shutdown hook. */
export function apply(ctx, config) {
  console.log('Office profile observer mounted')
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    console.log('Office profile ready')
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
