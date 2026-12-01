/** Managed skills acceptance through the normal office profile. */
import assert from 'node:assert/strict'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-skills-test'
export const inject = ['appReady', 'appExit', 'llm']
const service = (ctx, key) => { const value = ctx.get(key); assert.ok(value, `Missing test service ${key}`); return value }
class Reply extends LlmAdapter {
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'SKILL-TASK-OK' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
class FileExample extends LlmAdapter {
  count = 0
  constructor(path, content) { super(); this.path = path; this.content = content }
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream() {
    const first = this.count++ === 0
    yield { type: 'block-start', index: 0, blockType: first ? 'tool-call' : 'text' }
    yield { type: 'block-end', index: 0, block: first
      ? { type: 'tool-call', id: 'example-write', name: 'write', arguments: JSON.stringify({ file_path: this.path, content: this.content }) }
      : { type: 'text', text: 'EXAMPLE-DONE' } }
    yield { type: 'finish', reason: { kind: first ? 'tool-calls' : 'stop' } }
  }
}
async function examples(ctx, config, library, save) {
  const generated = '---\nname: self-created-review\ndescription: Review a local note\n---\nRead the selected note and list its claims.\n'
  const author = new FileExample('created-skill/SKILL.md', generated)
  const vaultModel = new FileExample('Notes/summary.md', '# Summary\n\nSee [[Index]] and [Source](../Index.md).\n')
  ctx.effect(() => service(ctx, 'llm').registerAdapter(['skill-author-test'], author))
  ctx.effect(() => service(ctx, 'llm').registerAdapter(['vault-test'], vaultModel))
  const create = async (id, provider, cwd, preset) => {
    const handle = await service(ctx, 'agents').create({ sessionId: id, meta: { cwd, agentPreset: preset }, agentOptions: { provider, model: 'text' }, setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, preset).then(() => undefined) })
    service(ctx, 'permissionPresets').set(handle.agent.session, 'workspace-write')
    return handle
  }
  const run = async (agent, text) => { agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })); await agent.whenIdle() }
  const draft = await create('skill-author-task', 'skill-author-test', config.workspace, 'office')
  try { await run(draft.agent, 'Create a review skill in created-skill/SKILL.md for me to inspect before installing.') } finally { await draft.dispose() }
  const path = join(config.workspace, 'created-skill')
  assert.equal(await readFile(join(path, 'SKILL.md'), 'utf8'), generated)
  const inspection = await library.inspect(path); assert.equal(inspection.name, 'self-created-review'); assert.deepEqual(inspection.findings, [])
  const generatedId = await library.import(path)
  assert.equal(library.history(generatedId)[0].content, 'Read the selected note and list its claims.')
  await library.setEnabled(generatedId, 1, false)
  const vault = join(config.workspace, 'vault'); await mkdir(vault); await writeFile(join(vault, 'Index.md'), '# Index\n')
  const vaultSkill = await library.import(await save('vault-notes', 'Edit only the selected vault. Keep wiki links and relative Markdown links intact.'))
  const workspace = await service(ctx, 'workspaceRegistry').create(vault)
  const experts = service(ctx, 'officeExperts')
  const expert = await experts.create({ name: 'Vault notes', instructions: 'Maintain local Markdown notes.', skills: ['vault-notes'], connectors: [], files: true, shell: false })
  const preset = await experts.prepare(expert.id, expert.revision, workspace.id)
  const handle = await create('vault-notes-task', 'vault-test', vault, preset)
  const approvals = ctx.on('approval/request', (request, next) => request.toolName === 'write' ? Promise.resolve('rejected') : next(), { prepend: true })
  try {
    await run(handle.agent, '/vault-notes Write Notes/summary.md linking to the existing Index note.')
    const note = await readFile(join(vault, 'Notes/summary.md'), 'utf8')
    assert.ok(note.includes('[[Index]]') && note.includes('[Source](../Index.md)'))
    assert.equal(await readFile(join(vault, 'Index.md'), 'utf8'), '# Index\n')
    const outside = join(config.workspace, 'outside-vault.md')
    const confined = await service(ctx, 'tools').execute({ agent: handle.agent, signal: AbortSignal.timeout(20_000), calls: [{ type: 'tool-call', id: 'outside-vault-no-escalation', name: 'write', arguments: JSON.stringify({ file_path: outside, content: 'Do not write this' }) }] })
    assert.equal(confined.results[0].result.isError, true)
    const rejected = await service(ctx, 'tools').execute({ agent: handle.agent, signal: AbortSignal.timeout(20_000), calls: [{ type: 'tool-call', id: 'outside-vault', name: 'write', arguments: JSON.stringify({ file_path: outside, content: 'Do not write this', sandbox_permissions: 'danger-full-access', justification: 'This test requests an outside-vault write.' }) }] })
    assert.equal(rejected.results[0].result.isError, true)
    await assert.rejects(access(outside))
    const requests = vaultModel.count
    await library.delete(vaultSkill, 1)
    await run(handle.agent, '/vault-notes Continue editing.')
    assert.equal(vaultModel.count, requests)
    assert.notEqual(handle.agent.session.snapshotEvents().at(-1).data.reason.kind, 'completed')
    assert.equal(await readFile(join(vault, 'Notes/summary.md'), 'utf8'), note)
  } finally { approvals(); await handle.dispose() }
  return { modelCreatedReviewImport: true, vaultLinksValid: true, outsideVaultRejected: true, removedVaultSkillStopsInvocation: true }
}
async function run(ctx, config) {
  const policyPath = join(config.home, 'profiles/web/cordis.patch.yml')
  const policyBefore = await readFile(policyPath, 'utf8')
  const library = service(ctx, 'officeSkills'); const skills = service(ctx, 'skills')
  const root = join(config.home, 'import-fixture')
  const save = async (name, text, extra = '') => {
    const directory = join(root, name); await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: Managed acceptance skill\n${extra}---\n${text}\n`)
    await writeFile(join(directory, 'reference.txt'), 'User source remains intact.\n')
    return directory
  }
  if (config.phase === 'resume') {
    const receipt = JSON.parse(await readFile(config.result, 'utf8'))
    assert.notEqual(receipt.firstPid, process.pid)
    const rows = (await library.list()).rows.filter(row => row.id !== undefined)
    assert.equal(rows.length, 4)
    assert.ok(rows.some(row => row.name === 'managed-alpha' && row.version === 2 && row.available))
    assert.ok(rows.some(row => row.name === 'managed-disabled' && !row.enabled && !row.available))
    assert.ok(rows.some(row => row.name === 'managed-missing' && !row.available))
    assert.equal(await skills.get('managed-removed'), undefined)
    assert.equal((await skills.get('managed-alpha')).content, 'Updated instruction copy')
    assert.equal(await readFile(join(root, 'managed-removed', 'reference.txt'), 'utf8'), 'User source remains intact.\n')
    assert.ok((await readFile(config.log, 'utf8')).includes('Original managed instructions'))
    await writeFile(config.result, JSON.stringify({ ...receipt, coldRestart: true, persistedEnablement: true, removedHidden: true, historyRetained: true }))
    return
  }
  const alphaPath = await save('managed-alpha', 'Original managed instructions')
  const alphaId = await library.import(alphaPath)
  const first = await skills.get('managed-alpha'); assert.ok(first?.resourceBase?.kind === 'directory')
  const replay = config.fixture === undefined ? undefined : installLlmReplay(ctx, { file: config.fixture, providers: [{ id: 'skill-test', models: [{ id: 'text' }] }] })
  if (replay === undefined) ctx.effect(() => service(ctx, 'llm').registerAdapter(['skill-test'], new Reply()))
  const handle = await service(ctx, 'agents').create({ sessionId: 'managed-skill-task', meta: { cwd: config.workspace, agentPreset: 'office' }, agentOptions: { provider: 'skill-test', model: 'text' }, setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined) })
  try {
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: config.prompt ?? '/managed-alpha Return SKILL-TASK-OK.' }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
    const session = handle.agent.session
    assert.equal(session.snapshotEvents().at(-1).data.reason.kind, 'completed')
    const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
    const log = [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(row => JSON.stringify(row)).join('\n') + '\n'
    assert.ok(log.includes('Original managed instructions'))
    await writeFile(config.log, log)
    await service(ctx, 'sessionPersistence').flush()
    replay?.assertConsumed()
  } finally { await handle.dispose() }
  await save('managed-alpha', 'Updated instruction copy')
  assert.equal(await library.update(alphaId, 1, alphaPath), 2)
  await writeFile(join(alphaPath, 'SKILL.md'), 'Not a skill')
  await assert.rejects(library.update(alphaId, 2, alphaPath), error => error.code === 'office-skills/invalid')
  assert.ok((await library.list()).rows.some(row => row.id === alphaId && row.version === 2))
  const disabled = await library.import(await save('managed-disabled', 'Disabled instruction'))
  await library.setEnabled(disabled, 1, false)
  const removed = await library.import(await save('managed-removed', 'Removed instruction'))
  await library.delete(removed, 1)
  await library.import(await save('managed-missing', 'Needs a program', 'metadata:\n  dsh:\n    requires:\n      commands: [dsh-nonexistent-s08-runtime]\n'))
  assert.equal(await skills.get('managed-missing'), undefined)
  assert.equal(await skills.get('managed-disabled'), undefined)
  const workspace = await service(ctx, 'workspaceRegistry').create(config.workspace)
  const experts = service(ctx, 'officeExperts')
  const expert = await experts.create({ name: 'Requires managed skill', instructions: 'Use the missing skill', skills: ['managed-missing'], connectors: [], files: false, shell: false })
  await assert.rejects(experts.prepare(expert.id, expert.revision, workspace.id), error => error.code === 'office-experts/dependencies')
  const exampleReceipt = await examples(ctx, config, library, save)
  assert.equal(await readFile(policyPath, 'utf8'), policyBefore)
  const receipt = { ...exampleReceipt, globalPolicyRetained: true, firstPid: process.pid, resourceDirectory: first.resourceBase.path, imported: true, updateFailureRetainsVersion: true, expertAdmissionRejectsMissing: true, sourceRetained: true }
  if (config.mode === 'bundle') {
    const manager = service(ctx, 'pluginManager')
    assert.equal((await manager.setBundleEnabled('@deepseek-ai/dsh-office-app', false)).application, 'applied')
    assert.equal(ctx.get('officeSkills'), undefined)
    assert.equal(await skills.get('managed-alpha'), undefined)
    assert.equal((await manager.setBundleEnabled('@deepseek-ai/dsh-office-app', true)).application, 'applied')
    assert.equal((await service(ctx, 'skills').get('managed-alpha')).content, 'Updated instruction copy')
    receipt.unloadReload = true
  }
  await writeFile(config.result, JSON.stringify(receipt))
}
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => { void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) }) }))
}
