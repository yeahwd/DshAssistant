/** Synthetic file tasks driven through the shipped Office profile across two process lifetimes. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createUserMessage, LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'

export const name = 'office-profile-test'
export const inject = ['appReady', 'appExit', 'llm']
const exec = promisify(execFile)

function service(ctx, key) {
  const value = ctx.get(key)
  assert.ok(value, `Missing test service ${key}`)
  return value
}

class TaskModel extends LlmAdapter {
  calls = new Map()
  nextTools = new Map()
  arrivals = new Map(['alpha', 'beta', 'gamma', 'delta', 'stopped'].map(id => [id, Promise.withResolvers()]))
  release = Promise.withResolvers()
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream({ model, signal }) {
    const count = this.calls.get(model) ?? 0
    this.calls.set(model, count + 1)
    if (model === 'stopped' && count % 2 === 0) {
      this.arrivals.get(model).resolve()
      await new Promise((resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    } else if (model === 'failed' && count % 2 === 0) throw new LlmError('Synthetic provider unavailable', 'AUTH')
    else if (count === 0) {
      this.arrivals.get(model)?.resolve()
      await this.release.promise
    }
    const requested = this.nextTools.get(model)
    this.nextTools.delete(model)
    const write = count === 0 && ['alpha', 'beta', 'gamma', 'delta'].includes(model)
    const block = requested ?? (write
      ? { type: 'tool-call', id: `${model}-write`, name: 'write', arguments: JSON.stringify({ file_path: 'result.txt', content: `${model}-only\n` }) }
      : { type: 'text', text: `${model}-reply-${count}` })
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: block.type === 'tool-call' ? 'tool-calls' : 'stop' } }
  }
}

const input = text => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
const eventsText = agent => JSON.stringify(agent.session.snapshotEvents())
const outcome = (ctx, agent) => service(ctx, 'sessionProjections').snapshot(agent.session, ['sessionOutcome']).values.sessionOutcome

async function run(ctx, config) {
  const registry = service(ctx, 'workspaceRegistry')
  const agents = service(ctx, 'agents')
  const model = new TaskModel()
  ctx.effect(() => service(ctx, 'llm').registerAdapter(['office-tasks-test'], model))
  const owned = []
  const create = async (id, directory, resume = false) => {
    const options = { agentOptions: { provider: 'office-tasks-test', model: id },
      setup: agentCtx => service(ctx, 'agentPresets').mount(agentCtx, 'office').then(() => undefined) }
    const handle = await (resume ? agents.resume({ ...options, resumeSessionId: `office-${id}` })
      : agents.create({ ...options, sessionId: `office-${id}`, meta: { cwd: directory, agentPreset: 'office' } }))
    owned.push(handle)
    if (!resume) service(ctx, 'permissionPresets').set(handle.agent.session, 'workspace-write')
    return handle.agent
  }
  const dump = async agent => {
    const session = agent.session
    const header = sessionFormatCatalog.encodeCurrentHeader({ ...session.header, delegationDepth: session.header.delegationDepth ?? 0 }, session.inheritedEventCount)
    await writeFile(config.log, [header, ...session.snapshotEvents().map(event => sessionFormatCatalog.encodeCurrentEvent(event))].map(record => JSON.stringify(record)).join('\n') + '\n')
  }
  try {
    if (config.phase === 'resume') {
      const receipt = JSON.parse(await readFile(config.result, 'utf8'))
      assert.notEqual(process.pid, receipt.firstPid)
      const alphaProject = registry.get(receipt.projects.alpha)
      const betaProject = registry.get(receipt.projects.beta)
      assert.equal(alphaProject.title, 'Alpha renamed')
      assert.deepEqual(alphaProject.sessionIds, ['office-alpha'])
      assert.deepEqual(betaProject.sessionIds, ['office-beta'])
      assert.ok(registry.pinnedSessionIds.includes('office-alpha'))
      assert.ok(registry.archivedSessionIds.includes('office-beta'))
      const alpha = await create('alpha', undefined, true)
      const beta = await create('beta', undefined, true)
      assert.equal(outcome(ctx, alpha), 'completed')
      assert.equal(outcome(ctx, beta), 'completed')
      assert.equal(outcome(ctx, await create('stopped', undefined, true)), 'stopped')
      assert.equal(outcome(ctx, await create('failed', undefined, true)), 'failed')
      assert.ok(eventsText(alpha).includes('alpha-private-request'))
      assert.ok(!eventsText(alpha).includes('beta-private-request'))
      assert.ok(eventsText(beta).includes('beta-private-request'))
      assert.ok(!eventsText(beta).includes('alpha-private-request'))
      assert.ok(eventsText(alpha).includes('Alpha task renamed'))
      model.calls.set('alpha', 5)
      alpha.followup(input('alpha-after-restart'))
      await alpha.whenIdle()
      assert.equal(outcome(ctx, alpha), 'completed')
      assert.ok(eventsText(alpha).includes('alpha-reply-5'))
      await registry.unarchiveSession(beta.id)
      await registry.pinSession(beta.id)
      assert.ok(!registry.archivedSessionIds.includes(beta.id))
      assert.ok(registry.pinnedSessionIds.includes(beta.id))
      assert.equal(await registry.delete(betaProject.id), true)
      assert.equal(registry.get(betaProject.id), undefined)
      for (const id of ['alpha', 'beta']) assert.equal(await readFile(join(config.workspace, id, 'result.txt'), 'utf8'), `${id}-only\n`)
      assert.ok(await service(ctx, 'sessionPersistence').stat(beta.id))
      await dump(alpha)
      await service(ctx, 'sessionPersistence').flush()
      await writeFile(config.result, JSON.stringify({ ...receipt, secondPid: process.pid, restart: true, continued: true,
        removedProjectPreservesFilesAndHistory: true, restoredPinArchiveAndTitles: true, restoredFailedAndStoppedOutcomes: true }))
      return
    }

    const projects = {}
    const tasks = {}
    for (const id of ['alpha', 'beta']) {
      const directory = join(config.workspace, id)
      await mkdir(directory)
      projects[id] = await registry.create(directory, id)
      tasks[id] = await create(id, directory)
      await projects[id].attachSession(tasks[id].id)
    }
    assert.equal(outcome(ctx, tasks.alpha), null)
    tasks.alpha.followup(input('alpha-private-request'))
    tasks.beta.followup(input('beta-private-request'))
    await Promise.all(['alpha', 'beta'].map(id => model.arrivals.get(id).promise))
    assert.equal(tasks.alpha.status, 'running')
    assert.equal(tasks.beta.status, 'running')
    assert.equal(outcome(ctx, tasks.alpha), 'incomplete')
    tasks.alpha.followup(input('alpha-appended-instruction'))
    model.release.resolve()
    await Promise.all(Object.values(tasks).map(agent => agent.whenIdle()))
    for (const id of ['alpha', 'beta']) {
      assert.equal(outcome(ctx, tasks[id]), 'completed')
      assert.equal(await readFile(join(config.workspace, id, 'result.txt'), 'utf8'), `${id}-only\n`)
    }
    assert.ok(eventsText(tasks.alpha).includes('alpha-appended-instruction'))
    assert.ok(!eventsText(tasks.beta).includes('alpha-appended-instruction'))
    await assert.rejects(projects.alpha.attachSession(tasks.beta.id), /cwd|path|workspace/)
    const writeAs = (agent, path) => service(ctx, 'tools').execute({ agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: 'permission-check', name: 'write', arguments: JSON.stringify({ file_path: path, content: 'permission-probe\n' }) }] })
    for (const [caller, target] of [['alpha', 'beta'], ['beta', 'alpha']]) {
      const path = join(config.workspace, target, 'cross-project.txt')
      const denied = await writeAs(tasks[caller], path)
      assert.equal(denied.results[0].result.isError, true)
      assert.match(JSON.stringify(denied.results[0].result), /file access denied under workspace-write/)
      await assert.rejects(readFile(path), { code: 'ENOENT' })
    }
    setSandboxMode(tasks.alpha.session, 'read-only')
    const denied = await writeAs(tasks.alpha, 'read-only.txt')
    assert.equal(denied.results[0].result.isError, true)
    assert.match(JSON.stringify(denied.results[0].result), /file access denied under read-only/)
    const allowed = await writeAs(tasks.beta, 'allowed.txt')
    assert.notEqual(allowed.results[0].result.isError, true)
    assert.equal(await readFile(join(config.workspace, 'beta/allowed.txt'), 'utf8'), 'permission-probe\n')
    await assert.rejects(readFile(join(config.workspace, 'alpha/read-only.txt')), { code: 'ENOENT' })
    setSandboxMode(tasks.alpha.session, 'workspace-write')
    await projects.alpha.setTitle('Alpha renamed')
    service(ctx, 'sessionTitle').rename(tasks.alpha.session, 'Alpha task renamed')
    await registry.pinSession(tasks.alpha.id)
    await registry.archiveSession(tasks.beta.id)

    const stopped = await create('stopped', config.workspace)
    stopped.followup(input('wait-for-stop'))
    await model.arrivals.get('stopped').promise
    stopped.cancel({ kind: 'user' })
    await stopped.whenIdle()
    assert.equal(stopped.status, 'idle')
    assert.equal(outcome(ctx, stopped), 'stopped')
    stopped.followup(input('continue-after-stop'))
    await stopped.whenIdle()
    assert.equal(outcome(ctx, stopped), 'completed')
    const failed = await create('failed', config.workspace)
    failed.followup(input('fail-first'))
    await failed.whenIdle()
    assert.equal(outcome(ctx, failed), 'failed')
    failed.followup(input('retry-after-failure'))
    await failed.whenIdle()
    assert.equal(outcome(ctx, failed), 'completed')

    model.arrivals.set('stopped', Promise.withResolvers())
    stopped.followup(input('stop-again-before-restart'))
    await model.arrivals.get('stopped').promise
    stopped.cancel({ kind: 'user' })
    await stopped.whenIdle()
    failed.followup(input('fail-again-before-restart'))
    await failed.whenIdle()
    assert.equal(outcome(ctx, stopped), 'stopped')
    assert.equal(outcome(ctx, failed), 'failed')

    const repository = join(config.workspace, 'repository')
    await mkdir(repository)
    const git = (...args) => exec('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: repository, env: {
      ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '', GIT_CONFIG_PARAMETERS: '', GIT_CONFIG_COUNT: '0',
      GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
    } })
    await git('init', '-b', 'main')
    await git('config', 'core.autocrlf', 'false')
    await writeFile(join(repository, 'tracked.txt'), 'committed\n')
    await git('add', 'tracked.txt')
    await git('-c', 'user.name=Office fixture', '-c', 'user.email=office@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-m', 'fixture')
    await writeFile(join(repository, '.git/info/exclude'), '.agents/\n')
    await writeFile(join(repository, 'tracked.txt'), 'staged-user-content\n')
    await git('add', 'tracked.txt')
    await writeFile(join(repository, 'tracked.txt'), 'unstaged-user-content\n')
    await writeFile(join(repository, 'untracked.txt'), 'untracked-user-content\n')
    const before = (await git('status', '--porcelain')).stdout
    const enabled = await service(ctx, 'pluginManager').setBundleEnabled('@deepseek-ai/dsh-experimental-forge-bundle', true)
    assert.equal(enabled.application, 'applied')
    const worktreeTasks = []
    for (const id of ['gamma', 'delta']) worktreeTasks.push(await create(id, repository))
    const checkouts = []
    for (const agent of worktreeTasks) checkouts.push(await service(ctx, 'worktrees').create(agent, { name: agent.id }))
    model.release = Promise.withResolvers()
    for (const agent of worktreeTasks) agent.followup(input(`${agent.id}-private-edit`))
    await Promise.all(['gamma', 'delta'].map(id => model.arrivals.get(id).promise))
    assert.ok(worktreeTasks.every(agent => agent.status === 'running'))
    model.release.resolve()
    await Promise.all(worktreeTasks.map(agent => agent.whenIdle()))
    for (const [index, agent] of worktreeTasks.entries()) {
      const path = checkouts[index].path
      assert.equal(service(ctx, 'workingDirectory').get(agent.session), path)
      assert.equal(await readFile(join(path, 'result.txt'), 'utf8'), `${['gamma', 'delta'][index]}-only\n`)
      assert.equal(await readFile(join(path, 'tracked.txt'), 'utf8'), 'committed\n')
      assert.equal(outcome(ctx, agent), 'completed')
    }
    const conflict = await service(ctx, 'tools').execute({ agent: worktreeTasks[0], signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: 'duplicate-worktree', name: 'create_worktree', arguments: JSON.stringify({ name: 'office-gamma' }) }] })
    assert.equal(conflict.results[0].result.isError, true)
    assert.match(JSON.stringify(conflict.results[0].result), /branch already exists/)
    for (const checkout of checkouts) {
      await git('-C', checkout.path, 'add', 'result.txt')
      await git('-C', checkout.path, '-c', 'user.name=Office fixture', '-c', 'user.email=office@example.invalid',
        '-c', 'commit.gpgSign=false', 'commit', '-m', checkout.branch)
    }
    const shellTool = service(ctx, 'tools').schemas(worktreeTasks[0]).find(tool => ['bash', 'powershell'].includes(tool.name))
    assert.ok(shellTool)
    model.nextTools.set('gamma', { type: 'tool-call', id: 'merge-conflict', name: shellTool.name,
      arguments: JSON.stringify({ description: 'Check conflicting changes from the other task',
        command: 'git -c user.name=Office -c user.email=office@example.invalid -c core.hooksPath=/dev/null merge --no-commit --no-ff office-delta' }) })
    worktreeTasks[0].followup(input('Check the merge and report any conflict without resolving it.'))
    await worktreeTasks[0].whenIdle()
    const merge = worktreeTasks[0].session.snapshotEvents().find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'merge-conflict')
    assert.ok(merge)
    assert.match(JSON.stringify(merge.data), /CONFLICT/)
    assert.match(JSON.stringify(merge.data), /\[exit code: 1\]/)
    const conflictFile = await readFile(join(checkouts[0].path, 'result.txt'), 'utf8')
    assert.match(conflictFile, /<<<<<<< HEAD[\s\S]*gamma-only[\s\S]*delta-only/)
    assert.ok((await git('-C', checkouts[0].path, 'ls-files', '--unmerged')).stdout.includes('result.txt'))
    await git('-C', checkouts[0].path, 'merge', '--abort')
    assert.equal((await git('status', '--porcelain')).stdout, before)
    assert.equal((await git('show', ':tracked.txt')).stdout, 'staged-user-content\n')
    assert.equal(await readFile(join(repository, 'tracked.txt'), 'utf8'), 'unstaged-user-content\n')
    assert.equal(await readFile(join(repository, 'untracked.txt'), 'utf8'), 'untracked-user-content\n')
    await dump(tasks.alpha)
    await service(ctx, 'sessionPersistence').flush()
    await writeFile(config.result, JSON.stringify({ firstPid: process.pid, projects: { alpha: projects.alpha.id, beta: projects.beta.id },
      concurrentTasks: true, separateMessagesAndFiles: true, independentFilePolicies: true, crossProjectWritesDenied: true, appendInstruction: true, stopAndContinue: true, failedAndRecovered: true,
      concurrentWorktrees: true, conflictReported: true, mergeConflictReported: true,
      mergeEvidence: { content: merge.data.message.content, conflictFile }, originalGitChangesPreserved: true }))
  } finally {
    model.release.resolve()
    for (const handle of owned) handle.agent.cancel({ kind: 'user' })
    await Promise.all(owned.map(handle => handle.agent.whenIdle()))
    for (const handle of owned.reverse()) await handle.dispose()
  }
}

/** Run only after the supported profile has finished activation. */
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void run(ctx, config).then(() => exit(0), error => { console.error(error); exit(1) })
  }))
}
