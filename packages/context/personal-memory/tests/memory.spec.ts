import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { LlmAdapter, ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import Memory, { type Config } from '../src/index.ts'
import { memoryCollectionSchema } from '../src/spec.ts'
import type { MemoryDraft, MemoryId, MemoryScope } from '../src/types.ts'

const config: Config = { maxEntries: 3, maxTextBytes: 200, maxTopicBytes: 40, contextOrder: 100, protectedCredentialRefs: ['TEST_MEMORY_KEY'] }
const personal: MemoryScope = { kind: 'personal' }
const workspaceA: MemoryScope = { kind: 'workspace', workspaceId: 'a' as WorkspaceId }
const workspaceB: MemoryScope = { kind: 'workspace', workspaceId: 'b' as WorkspaceId }
const draft: MemoryDraft = { topic: 'format', text: 'Use short paragraphs.', enabled: true }

async function fixture(root?: string) {
  const directory = root ?? await mkdtemp(join(tmpdir(), 'personal-memory-'))
  if (root === undefined) onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: directory })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const workspaces = [
    { id: 'a' as WorkspaceId, sessionIds: [SessionId('task-a')] },
    { id: 'b' as WorkspaceId, sessionIds: [SessionId('task-b')] },
  ]
  ctx.provide('workspaceRegistry', { get: (id: WorkspaceId) => workspaces.find(row => row.id === id), list: () => workspaces })
  const credentials = { resolve: vi.fn(async () => ({ value: 'short-value', source: 'test' })), listRecords: async () => [], readRecord: async () => undefined }
  ctx.provide('credentials', credentials)
  const fiber = await ctx.plugin(Memory, config)
  const memory = ctx.personalMemory
  return { ctx, memory, directory, fiber, credentials }
}

class CapturingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'Ready.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Ready.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('persists explicit facts, corrections, disabled scope and physical deletion across restart', async () => {
  const first = await fixture()
  const created = await first.memory.save(personal, 0, draft)
  const id = created.entries[0]!.id
  await first.memory.save(personal, 1, { ...draft, text: 'Use numbered lists.' }, id)
  await first.memory.setEnabled(personal, 2, false)
  await first.ctx.fiber.dispose()
  const second = await fixture(first.directory)
  expect(second.memory.read(personal)).toMatchObject({ revision: 3, enabled: false, entries: [{ id, revision: 2, text: 'Use numbered lists.' }] })
  await second.memory.delete(personal, 3, id)
  const disk = await readFile(join(first.directory, 'personal_memory.json'), 'utf8')
  expect(disk).not.toContain('Use numbered lists.')
  expect(disk).not.toContain('Use short paragraphs.')
  await second.ctx.fiber.dispose()
  const third = await fixture(first.directory)
  expect(third.memory.read(personal)).toEqual({ revision: 4, enabled: false, entries: [] })
})

it('isolates workspace recall, applies priority, supersedes corrections and logs exactly the current selection', async () => {
  const { ctx, memory } = await fixture()
  await ctx.plugin(AgentLoop, { agents: [] })
  const adapter = new CapturingAdapter()
  ctx.llm.registerAdapter(['memory-test'], adapter)
  const a = await ctx.agentLoop.create(SessionId('task-a'), { provider: 'memory-test', model: 'test' })
  const b = await ctx.agentLoop.create(SessionId('task-b'), { provider: 'memory-test', model: 'test' })
  const home = await memory.save(personal, 0, draft)
  const savedA = await memory.save(workspaceA, 0, { ...draft, text: 'Workspace A prefers tables.' })
  await memory.save(workspaceB, 0, { topic: 'private', text: 'Workspace B private fact.', enabled: true })
  const turn = async (agent: typeof a) => {
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Use my saved preference.' }] }))
    await agent.whenIdle()
    const request = adapter.requests.at(-1)!
    const snapshots = request.messages.filter(message => message.role === 'user' && message.source?.kind === 'runtime-context')
    const latest = JSON.stringify(snapshots.at(-1))
    const logged = agent.session.snapshotEvents().filter(event => event.type === 'user/message' && event.data.source.kind === 'runtime-context')
    expect(logged.at(-1)).toMatchObject({ data: snapshots.at(-1) })
    return latest
  }
  const initial = await turn(a)
  expect(initial).toContain('Workspace A prefers tables.')
  expect(initial).not.toContain('Workspace B private fact.')
  expect(initial).not.toContain('Use short paragraphs.')
  const other = await turn(b)
  expect(other).toContain('Workspace B private fact.')
  expect(other).toContain('Use short paragraphs.')
  expect(other).not.toContain('Workspace A prefers tables.')
  await memory.save(workspaceA, savedA.revision, { ...draft, text: 'Workspace A prefers bullets with {{literal}}.' }, savedA.entries[0]!.id)
  const corrected = await turn(a)
  expect(corrected).toContain('Workspace A prefers bullets with {{literal}}.')
  expect(corrected).not.toContain('Workspace A prefers tables.')
  await memory.delete(workspaceA, 2, savedA.entries[0]!.id)
  expect(await turn(a)).toContain('Use short paragraphs.')
  await memory.setEnabled(personal, home.revision, false)
  const empty = await turn(a)
  expect(empty).not.toContain('Use short paragraphs.')
  expect(empty).not.toContain('Workspace A prefers')
  expect(initial).toContain('Workspace A prefers tables.')
  expect(JSON.stringify(a.session.snapshotEvents())).toContain('Workspace A prefers tables.')
})

it('rejects concurrent stale writes, duplicate normalized topics, missing identities and invalid scopes', async () => {
  const { memory } = await fixture()
  const results = await Promise.allSettled([memory.save(personal, 0, draft), memory.save(personal, 0, { ...draft, topic: 'another' })])
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
  await expect(memory.save(personal, 1, { ...draft, topic: ' ＦＯＲＭＡＴ ' })).rejects.toMatchObject({ code: 'personal-memory/invalid' })
  await expect(memory.save(personal, 1, draft, 'absent' as MemoryId)).rejects.toMatchObject({ code: 'personal-memory/invalid' })
  await expect(memory.delete(personal, 1, 'absent' as MemoryId)).rejects.toMatchObject({ code: 'personal-memory/conflict' })
  expect(() => memory.read({ kind: 'workspace', workspaceId: 'missing' as WorkspaceId })).toThrow()
  expect(memory.read(personal).entries).toHaveLength(1)
})

it.each(['password: abc', '密钥 abc', 'sk-1234567890abcdefghijklmnop', 'https://user:pass@example.test', 'short-value', '-----BEGIN PRIVATE KEY-----'])('rejects sensitive input without persisting it: %s', async (text) => {
  const { memory } = await fixture()
  await expect(memory.save(personal, 0, { ...draft, text })).rejects.toMatchObject({ code: 'personal-memory/sensitive' })
  expect(memory.read(personal).entries).toEqual([])
})

it('fails closed when credential inspection fails and leaves the scope unchanged', async () => {
  const { memory, credentials } = await fixture()
  credentials.resolve.mockRejectedValueOnce(new Error('Credential storage unavailable'))
  await expect(memory.save(personal, 0, draft)).rejects.toThrow('Credential storage unavailable')
  expect(memory.read(personal).revision).toBe(0)
})

it('refuses non-owner management before reading or writing any scope', async () => {
  const { ctx, memory } = await fixture()
  await memory.save(personal, 0, draft)
  const guest = ctx.extend({ invocation: {
    peer: { principal: { kind: 'memory-test-viewer' } },
    request: { namespace: 'personalMemory', method: 'read', args: {} },
  } }).personalMemory
  expect(() => guest.read(personal)).toThrow('Memory belongs to the local owner')
  expect(() => guest.save(personal, 1, draft)).toThrow('Memory belongs to the local owner')
  expect(() => guest.setExtraction(personal, 1, true)).toThrow('Memory belongs to the local owner')
  expect(() => guest.setEnabled(personal, 1, false)).toThrow('Memory belongs to the local owner')
  expect(() => guest.delete(personal, 1, 'missing' as MemoryId)).toThrow('Memory belongs to the local owner')
})

it('enforces deployment limits and rejects malformed persisted identities', async () => {
  const { memory } = await fixture()
  for (const invalid of [{ ...draft, topic: ' ' }, { ...draft, topic: 'x'.repeat(41) }, { ...draft, text: ' ' }, { ...draft, text: '字'.repeat(67) }]) {
    await expect(memory.save(personal, 0, invalid)).rejects.toMatchObject({ code: 'personal-memory/invalid' })
  }
  for (let index = 0; index < 3; index++) await memory.save(personal, index, { ...draft, topic: `topic ${index}` })
  await expect(memory.save(personal, 3, { ...draft, topic: 'fourth' })).rejects.toMatchObject({ code: 'personal-memory/invalid' })
  expect(memoryCollectionSchema.safeParse({ revision: 0, enabled: true, entries: [{ ...draft, id: 'bad', revision: 1 }] }).success).toBe(false)
  expect(() => Memory.Config({ ...config, maxEntries: 0 })).toThrow()
})

it('drains an admitted write before unload and rejects later writes', async () => {
  const { memory, fiber, credentials, ctx } = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  onTestFinished(() => { release.resolve(undefined) })
  credentials.resolve.mockImplementationOnce(async () => { entered.resolve(undefined); await release.promise; return { value: 'short-value', source: 'test' } })
  const writing = memory.save(personal, 0, draft)
  await entered.promise
  const unloading = Promise.withResolvers<undefined>()
  fiber.ctx.effect(() => () => { unloading.resolve(undefined) })
  const disposed = fiber.dispose()
  await unloading.promise
  release.resolve(undefined)
  await writing
  await disposed
  await expect(memory.save(personal, 1, draft)).rejects.toThrow('disposed')
  const assembly = await ctx.systemPrompt.assemble({})
  expect(assembly.contexts.some(entry => entry.name === 'personal-memory')).toBe(false)
})

it('requires opt-in, isolates candidates, rejects revoked or cancelled writes and recalls only owner-confirmed facts', async () => {
  const { ctx, memory, credentials } = await fixture()
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['memory-test'], new CapturingAdapter())
  const agent = await ctx.agentLoop.create(SessionId('task-a'), { provider: 'memory-test', model: 'test' })
  const signal = new AbortController().signal
  const resolve = () => ctx.tools.resolve({ agent, signal, modelSelection: { provider: 'memory-test', model: 'test' } })
  const disabled = await resolve()
  expect(ctx.tools.schemas(agent, disabled).some(tool => tool.name === 'propose_memory')).toBe(false)
  disabled.dispose()
  await memory.setExtraction(workspaceB, 0, true)
  const isolated = await resolve()
  expect(ctx.tools.schemas(agent, isolated).some(tool => tool.name === 'propose_memory')).toBe(false)
  isolated.dispose()
  await memory.setExtraction(workspaceA, 0, true)
  const tools = await resolve()
  onTestFinished(() => { tools.dispose() })
  const call = (revision: number, text: string, callSignal = signal) => ctx.tools.execute({ agent, signal: callSignal, toolSet: tools,
    calls: [{ type: 'tool-call', id: ToolCallId('extract'), name: 'propose_memory', arguments: JSON.stringify({ scope: 'workspace', revision, topic: 'format', text }) }],
  })
  expect((await call(1, 'password: secret')).results[0]?.result.isError).toBe(true)
  expect((await call(0, 'Use tables.')).results[0]?.result.isError).toBe(true)
  expect((await call(1, 'Use tables.')).results[0]?.result.isError).toBe(false)
  const candidate = memory.read(workspaceA).entries[0]!
  expect(candidate).toMatchObject({ pending: true, enabled: false, text: 'Use tables.' })
  expect(memoryCollectionSchema.safeParse({ ...memory.read(workspaceA), entries: [{ ...candidate, enabled: true }] }).success).toBe(false)
  expect((await ctx.systemPrompt.assemble({ agent })).contexts.find(row => row.name === 'personal-memory')?.text).not.toContain('Use tables.')
  await memory.save(workspaceA, 2, { ...candidate, enabled: true }, candidate.id)
  expect(memory.read(workspaceA).entries[0]?.pending).toBeUndefined()
  expect((await ctx.systemPrompt.assemble({ agent })).contexts.find(row => row.name === 'personal-memory')?.text).toContain('Use tables.')
  await memory.setExtraction(workspaceA, 3, false)
  expect((await call(4, 'Do not write.')).results[0]?.result.isError).toBe(true)
  await memory.setExtraction(workspaceA, 4, true)
  await memory.delete(workspaceA, 5, candidate.id)
  const entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const cancelled = new AbortController()
  onTestFinished(() => { release.resolve(undefined) })
  credentials.resolve.mockImplementationOnce(async () => { entered.resolve(undefined); await release.promise; return { value: 'short-value', source: 'test' } })
  const writing = call(6, 'Cancelled fact.', cancelled.signal)
  await entered.promise
  cancelled.abort()
  release.resolve(undefined)
  expect((await writing).results[0]?.result.isError).toBe(true)
  expect(memory.read(workspaceA).entries).toEqual([])
})
