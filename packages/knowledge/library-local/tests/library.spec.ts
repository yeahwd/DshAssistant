import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import Library from '@deepseek-ai/dsh-library'
import type { LibrarySourceId } from '@deepseek-ai/dsh-library/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import LocalLibrary, { type Config } from '../src/index.ts'

const A = 'workspace-a' as WorkspaceId, B = 'workspace-b' as WorkspaceId
const signal = () => new AbortController().signal
const config: Config = {
  maxSources: 10, maxFileBytes: 4096, maxLineBytes: 200, maxResults: 5,
  maxResultBytes: 8192, maxQueryBytes: 80, maxCategoryBytes: 40,
}
async function fixture(root?: string, caps: Partial<Config> = {}) {
  const directory = root ?? await mkdtemp(join(tmpdir(), 'library-'))
  if (root === undefined) onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const workspace = join(directory, 'workspace')
  await mkdir(workspace, { recursive: true })
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(directory, 'data') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  const workspaces = [{ id: A, path: workspace }, { id: B, path: join(directory, 'other') }]
  ctx.provide('workspaceRegistry', { get: (id: WorkspaceId) => workspaces.find(row => row.id === id), list: () => workspaces } as never)
  await ctx.plugin(Library)
  const fiber = await ctx.plugin(LocalLibrary, { ...config, ...caps })
  return { ctx, library: ctx.library, fiber, directory, workspace, workspaces }
}

it('imports, reclassifies and rebuilds durable registrations across restart without persisting excerpts', async () => {
  const a = await fixture()
  await writeFile(join(a.workspace, 'report.md'), '# Report\nCopper delivery is Friday.\n')
  const imported = await a.library.importFile(A, './report.md', 'Planning', signal())
  expect(imported.state).toBe('indexed')
  const updated = await a.library.importFile(A, 'report.md', 'Delivery', signal())
  expect(updated.id).toBe(imported.id)
  const result = await a.library.search(A, 'copper Friday', signal())
  expect(result).toMatchObject({ incomplete: [], truncated: false, hits: [{ source: { id: imported.id, category: 'Delivery' }, text: 'Copper delivery is Friday.', citation: { startLine: 2, endLine: 2 } }] })
  expect(await readFile(join(a.directory, 'data/local_library.json'), 'utf8')).not.toContain('Copper delivery')
  await a.ctx.fiber.dispose()
  const b = await fixture(a.directory)
  expect(await b.library.resolve(A, result.hits[0]!.citation, signal())).toEqual(result.hits[0])
  await b.library.delete(A, imported.id, signal())
  expect(await b.library.search(A, 'Copper', signal())).toEqual({ hits: [], incomplete: [], truncated: false })
  expect(await readFile(join(b.workspace, 'report.md'), 'utf8')).toContain('Copper')
  await expect(b.library.resolve(A, result.hits[0]!.citation, signal())).rejects.toMatchObject({ code: 'library/missing' })
})

it('invalidates a changed or deleted document before returning old content or resolving a citation', async () => {
  const f = await fixture(), path = join(f.workspace, 'source.txt')
  await writeFile(path, 'amber')
  await f.library.importFile(A, 'source.txt', '', signal())
  const old = (await f.library.search(A, 'amber', signal())).hits[0]!
  await writeFile(path, 'copper')
  expect((await f.library.search(A, 'amber', signal())).hits).toEqual([])
  await expect(f.library.resolve(A, old.citation, signal())).rejects.toMatchObject({ code: 'library/changed' })
  expect((await f.library.search(A, 'copper', signal())).hits[0]!.text).toBe('copper')
  await rm(path)
  expect(await f.library.search(A, 'copper', signal())).toMatchObject({ hits: [], incomplete: [{ issue: 'missing' }] })
})

it('reports malformed, unsupported, binary and oversized inputs without claiming an indexed source', async () => {
  const f = await fixture()
  for (const [path, bytes, issue] of [
    ['bad.json', '{', 'invalid'], ['report.docx', 'zip?', 'unsupported'], ['nul.txt', '\0secret', 'invalid'],
    ['long.md', 'x'.repeat(201), 'too-large'], ['huge.txt', 'x'.repeat(4097), 'too-large'],
  ]) {
    await writeFile(join(f.workspace, path!), bytes!)
    expect(await f.library.importFile(A, path!, '', signal())).toMatchObject({ state: 'incomplete', issue })
  }
  await writeFile(join(f.workspace, 'encoding.txt'), new Uint8Array([0xff, 0xfe, 0x80]))
  expect(await f.library.importFile(A, 'encoding.txt', '', signal())).toMatchObject({ issue: 'invalid' })
  expect((await f.library.search(A, 'secret', signal())).hits).toEqual([])
})

it('rejects traversal, cross-workspace citations and unknown workspaces before file reads', async () => {
  const f = await fixture()
  await writeFile(join(f.workspace, 'secret.txt'), 'private fact')
  await f.library.importFile(A, 'secret.txt', '', signal())
  const hit = (await f.library.search(A, 'private', signal())).hits[0]!
  const read = vi.spyOn(f.ctx.fs, 'readBytes')
  await expect(f.library.resolve(B, hit.citation, signal())).rejects.toMatchObject({ code: 'library/missing' })
  for (const path of ['../secret.txt', '/tmp/secret.txt', 'C:\\secret.txt']) await expect(f.library.importFile(A, path, '', signal())).rejects.toMatchObject({ code: 'library/forbidden' })
  f.workspaces.splice(0, 1)
  await expect(f.library.search(A, 'private', signal())).rejects.toMatchObject({ code: 'library/forbidden' })
  expect(read).not.toHaveBeenCalled()
})

it.skipIf(process.platform === 'win32')('rechecks symlink containment and OS access before cached text is returned', async () => {
  const f = await fixture(), file = join(f.workspace, 'source.txt'), outside = join(f.directory, 'outside.txt')
  await writeFile(file, 'inside secret')
  await writeFile(outside, 'outside secret')
  await f.library.importFile(A, 'source.txt', '', signal())
  await chmod(file, 0)
  try { expect(await f.library.search(A, 'secret', signal())).toMatchObject({ hits: [], incomplete: [{ issue: 'forbidden' }] }) }
  finally { await chmod(file, 0o600) }
  await rm(file); await symlink(outside, file)
  const read = vi.spyOn(f.ctx.fs, 'readBytes')
  expect(await f.library.search(A, 'secret', signal())).toMatchObject({ hits: [], incomplete: [{ issue: 'forbidden' }] })
  expect(read).not.toHaveBeenCalled()
})

it('serializes imports, cancels queued work and drains pending reads before provider disposal', async () => {
  const f = await fixture()
  await writeFile(join(f.workspace, 'a.txt'), 'current')
  const rows = await Promise.all([f.library.importFile(A, 'a.txt', 'one', signal()), f.library.importFile(A, 'a.txt', 'two', signal())])
  expect(rows[0].id).toBe(rows[1].id)
  const entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const read = f.ctx.fs.readBytes.bind(f.ctx.fs)
  vi.spyOn(f.ctx.fs, 'readBytes').mockImplementation(async (...args) => { entered.resolve(undefined); await release.promise; return read(...args) })
  const searching = f.library.search(A, 'current', signal())
  await entered.promise
  const controller = new AbortController()
  const queued = f.library.importFile(A, 'a.txt', 'cancelled', controller.signal)
  const rejected = expect(queued).rejects.toThrow()
  controller.abort()
  let disposed = false
  const disposing = f.fiber.dispose().then(() => { disposed = true })
  expect(disposed).toBe(false)
  release.resolve(undefined)
  expect((await searching).hits).toHaveLength(1)
  await rejected; await disposing
  expect(f.library.hasSources(A)).toBe(false)
  expect(() => f.library.list(A, signal())).toThrow('unavailable')
})

it('refuses every Remote method for a non-owner before invoking the provider', async () => {
  const f = await fixture()
  const guest = f.ctx.extend({ invocation: { peer: { principal: { kind: 'library-test-viewer' } }, request: { namespace: 'library', method: 'list', args: {} } } }).library
  const citation = { sourceId: 'missing' as LibrarySourceId, version: '', startLine: 1, endLine: 1 }
  for (const call of [() => guest.list(A, signal()), () => guest.importFile(A, 'x', '', signal()), () => guest.delete(A, citation.sourceId, signal()), () => guest.search(A, 'x', signal()), () => guest.resolve(A, citation, signal())]) expect(call).toThrow('host owner')
})

it('bounds query, source count and complete responses, and reports truncated hits', async () => {
  const f = await fixture(undefined, { maxSources: 1, maxResults: 1 })
  await writeFile(join(f.workspace, 'a.txt'), 'needle one\nneedle two')
  await f.library.importFile(A, 'a.txt', '', signal())
  expect(await f.library.search(A, 'needle', signal())).toMatchObject({ hits: [{ text: 'needle one' }], truncated: true })
  await expect(f.library.search(A, '好'.repeat(30), signal())).rejects.toMatchObject({ code: 'library/invalid' })
  await expect(f.library.importFile(A, 'b.txt', '', signal())).rejects.toMatchObject({ code: 'library/too-large' })
  const tiny = await fixture(undefined, { maxResultBytes: 1 })
  await expect(tiny.library.list(A, signal())).rejects.toMatchObject({ code: 'library/too-large' })
})

it('separates same-ID citations from two collections and denies reads after revocation', async () => {
  const { library } = await fixture()
  const id = 'same:file' as LibrarySourceId
  let allowed = true
  function collection(text: string) {
    const hit = { source: { id, workspaceId: A, path: 'notes', category: 'Shared' },
      citation: { sourceId: id, version: 'v1', startLine: 1, endLine: 1 }, text }
    return { hasSources: (w: WorkspaceId) => w === A && allowed,
      search: async () => ({ hits: [hit], incomplete: [], truncated: false }), resolve: async () => hit }
  }
  const provider = collection('First')
  const dispose = library.registerCollection('first', provider)
  library.registerCollection('second', collection('Second'))
  const hits = (await library.search(A, 'notes', signal())).hits
  expect(hits.map(hit=>hit.source.id)).toEqual(['collection:first:same:file','collection:second:same:file'])
  const first=hits[0]!,second=hits[1]!
  expect((await library.resolve(A,second.citation,signal())).text).toBe('Second')
  await expect(library.resolve(A,{ ...first.citation,version:'old' },signal())).rejects.toMatchObject({ code:'library/changed' })
  await expect(library.resolve(B,first.citation,signal())).rejects.toMatchObject({ code:'library/forbidden' })
  dispose()
  await expect(library.resolve(A,first.citation,signal())).rejects.toMatchObject({ code:'library/forbidden' })
  library.registerCollection('first', provider)
  dispose()
  expect((await library.resolve(A, first.citation, signal())).text).toBe('First')
  allowed=false
  await expect(library.resolve(A,second.citation,signal())).rejects.toMatchObject({ code:'library/forbidden' })
})
