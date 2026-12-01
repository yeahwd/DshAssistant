import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { it, expect, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility, descriptorOf } from '@deepseek-ai/dsh-storage-domain'
import { SqliteStorageBackend } from '@deepseek-ai/dsh-storage-sqlite'
import { accountsSchema, Directory, workplaceDomain } from '@deepseek-ai/dsh-workplace-identity/src/access.ts'
import { teamDomain, TeamLibrary } from '../src/collaboration/library.ts'
import { catalogDomain } from '../src/catalog/releases.ts'
import { purgeObjectReferences } from '../src/retention.ts'
import { Releases, publicationDomain } from '../src/publication/releases.ts'
import { Objects, objectDomain } from '../src/objects.ts'

type Actor = Parameters<Objects['metadata']>[0]
function actor(org: string, user: string): Actor {
  return { org: org as Actor['org'], user: user as Actor['user'], status: 'active', role: 'member' }
}
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'workplace-db-'))
  const path = join(dir, 'db')
  const backend = new SqliteStorageBackend({ path, journalMode: 'wal' })
  const ctx = new Context()
  const storage = ctx.plugin(Storage)
  await storage
  const off = ctx.storage.backend.register('sqlite', backend)
  const facility = new DomainFacility(ctx, { backend: 'sqlite', routes: {} })
  onTestFinished(async () => {
    await facility.closeAll()
    off()
    await backend.close()
    await storage.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  const data = new Map<string, Buffer>()
  const bucket = {
    has: (key: string) => Promise.resolve(data.has(key)),
    put: vi.fn((key: string, bytes: Buffer) => { data.set(key, bytes); return Promise.resolve() }),
    get: vi.fn((key: string) => { const bytes = data.get(key); if (!bytes) throw new Error('absent'); return Promise.resolve(bytes) }),
    remove: vi.fn((key: string) => { data.delete(key); return Promise.resolve() }),
  }
  const db = await facility.open(objectDomain)
  const objects = new Objects(db, bucket)
  await objects.recover('private')
  return { db, objects, bucket, facility, path, backend, data, ctx }
}

it('replays durable upload and delete intents and keeps signed object identities retired', async () => {
  const f = await fixture(), auth = () => actor('north', 'sam'), id = randomUUID(), bytes = Buffer.from('journal')
  f.bucket.put.mockRejectedValueOnce(new Error('offline'))
  await expect(f.objects.upload(auth, id, bytes)).rejects.toThrow('offline')
  expect(() => f.objects.metadata(auth(), id)).toThrow()
  await f.db.close()
  const db = await f.facility.open(objectDomain), reopened = new Objects(db, f.bucket)
  await reopened.recover('private')
  expect(await reopened.download(auth, id)).toEqual(bytes)
  expect(() => reopened.metadata(actor('south', 'sam'), id)).toThrow()
  expect(() => reopened.metadata(actor('north', 'lee'), id)).toThrow()
  f.bucket.remove.mockRejectedValueOnce(new Error('offline'))
  await expect(reopened.remove(auth, id)).rejects.toThrow('offline')
  expect(() => reopened.metadata(auth(), id)).toThrow()
  await reopened.recover('private')
  await expect(reopened.upload(auth, id, bytes)).rejects.toMatchObject({ status: 409 })
})

it('rejects an inconsistent restore or an authorization change during a read', async () => {
  const f = await fixture(), id = randomUUID(), auth = () => actor('north', 'sam')
  await f.objects.upload(auth, id, Buffer.from('one'))
  const changed = vi.fn(auth).mockImplementationOnce(auth).mockImplementation(() => { throw new Error('revoked') })
  await expect(f.objects.download(changed, id)).rejects.toThrow('revoked')
  await expect(f.objects.recover('another')).rejects.toThrow('bucket mismatch')
  f.bucket.get.mockResolvedValueOnce(Buffer.from('two'))
  await expect(f.objects.recover('private')).rejects.toThrow('integrity mismatch')
})

it('rolls back both a failed candidate version stamp and the accompanying record write', async () => {
  const f = await fixture(), auth = () => actor('north', 'sam'), id = randomUUID()
  await f.objects.upload(auth, id, Buffer.from('before migration'))
  await f.db.close()
  const sql = new DatabaseSync(f.path)
  onTestFinished(() => { sql.close() })
  sql.exec("CREATE TRIGGER reject_stamp BEFORE UPDATE OF version ON units BEGIN SELECT RAISE(ABORT, 'stamp refused'); END")
  const candidate = await f.backend.kv.open({ ...descriptorOf(objectDomain), version: 2, compatibleVersions: [1] })
  try {
    await expect(candidate.setGlobal({ location: null })).rejects.toThrow('stamp refused')
    expect(sql.prepare('SELECT version FROM units WHERE name=?').get(objectDomain.name)?.version).toBe(1)
  } finally { await candidate.close() }
  const restored = new Objects(await f.facility.open(objectDomain), f.bucket)
  await restored.recover('private')
  expect((await restored.download(auth, id)).toString()).toBe('before migration')
})

it('refuses to overwrite unexpected bucket changes when reconciling uploads and deletions', async () => {
  const f = await fixture(), id = randomUUID(), auth = () => actor('north', 'sam')
  f.bucket.put.mockRejectedValueOnce(new Error('offline'))
  await expect(f.objects.upload(auth, id, Buffer.from('original'))).rejects.toThrow('offline')
  const path = f.bucket.put.mock.calls[0]![0]
  f.data.set(path, Buffer.from('external'))
  await expect(f.objects.recover('private')).rejects.toThrow('integrity mismatch')
  expect(f.data.get(path)?.toString()).toBe('external')
  f.data.delete(path)
  await f.objects.recover('private')
  f.data.set(path, Buffer.from('external'))
  await expect(f.objects.remove(auth, id)).rejects.toThrow('integrity mismatch')
  expect(f.bucket.remove).not.toHaveBeenCalled()
  f.data.set(path, Buffer.from('original'))
  await f.objects.recover('private')
  f.data.set(path, Buffer.from('reappeared'))
  await expect(f.objects.recover('private')).rejects.toThrow('Retired workplace object')
})

it('keeps review retries atomic and rejects an overlapping proposal without changing accepted history', async () => {
  const f = await fixture()
  const accounts = accountsSchema.parse([{ org: 'north', user: 'sam', role: 'admin' }])
  const directory = new Directory(await f.facility.open(workplaceDomain), { authenticate: async () => 'sam' }, 60000, 8)
  onTestFinished(() => directory.stop())
  await directory.bootstrap(accounts)
  const token = await directory.login('sam', 'fixture')
  const auth = () => directory.self(token)
  const library = new TeamLibrary(await f.facility.open(teamDomain), f.objects, directory, 1024, 24)
  const id = randomUUID(), source = '\uFEFFHeading\r\nBody\r\n'
  await f.objects.upload(auth, id, Buffer.from(source))
  await library.share(auth, id, 'notes.txt')
  const proposal = { kind: 'suggest' as const, owner: 'sam', id, op: randomUUID(), base: 0, text: source.replace('Body', 'Proposal') }
  await Promise.all([library.edit(auth, proposal), library.edit(auth, proposal)])
  expect(library.read(auth(), 'sam', id).suggestions).toHaveLength(1)
  await expect(library.edit(auth, { ...proposal, text: 'different' })).rejects.toMatchObject({ status: 409 })
  await library.edit(auth, { ...proposal, op: randomUUID(), kind: 'publish', text: source.replace('Body', 'Approved') })
  const review = { kind: 'review' as const, owner: 'sam', id, suggestion: proposal.op, accept: true, op: randomUUID() }
  await expect(library.edit(auth, review)).rejects.toMatchObject({ code: 'overlap' })
  const current = library.read(auth(), 'sam', id)
  expect(current.versions.map(v => v.text)).toEqual([source, source.replace('Body', 'Approved')])
  expect(current.suggestions[0]?.state).toBe('pending')
  await expect(library.edit(auth, { ...proposal, op: randomUUID(), base: 99 })).rejects.toMatchObject({ code: 'unknown-version' })
  for (const bytes of [Buffer.from([255]), Buffer.from('one\r\ntwo\n'), Buffer.from('lone\r'), Buffer.from('null\0')]) {
    const object = randomUUID()
    await f.objects.upload(auth, object, bytes)
    await expect(library.share(auth, object, 'in.txt')).rejects.toMatchObject({ status: 415 })
  }
  expect(await f.objects.download(auth, id)).toEqual(Buffer.from(source))
})

it('keeps publication selection atomic and invalidates public reads across withdrawal and membership changes', async () => {
  const f = await fixture()
  const directory = new Directory(await f.facility.open(workplaceDomain), { authenticate: async () => 'sam' }, 60000, 8)
  onTestFinished(() => directory.stop())
  await directory.bootstrap(accountsSchema.parse([{ org: 'north', user: 'sam', role: 'admin' }]))
  const token = await directory.login('sam', 'fixture')
  const auth = () => directory.self(token)
  const releases = new Releases(await f.facility.open(publicationDomain), f.objects, directory, 2)
  const object = randomUUID(), site = randomUUID(), origin = 'http://localhost:17000'
  await f.objects.upload(auth, object, Buffer.from('<html>one</html>'))
  await releases.change(auth, { action: 'stage', title: 'First', object, site, revision: 0 }, null)
  const publish = { action: 'publish' as const, object, site, revision: 1 }
  await expect(releases.change(auth, publish, null)).rejects.toMatchObject({ status: 503 })
  const attempts = await Promise.allSettled([releases.change(auth, publish, origin), releases.change(auth, publish, origin)])
  expect(attempts.map(a => a.status)).toEqual(['fulfilled', 'rejected'])
  await expect(releases.publicBytes(site, origin + '0')).rejects.toMatchObject({ status: 404 })
  const bytes = Promise.withResolvers<Buffer>()
  const reading = Promise.withResolvers<boolean>()
  f.bucket.get.mockImplementationOnce(async () => { reading.resolve(true); return bytes.promise })
  const pending = releases.publicBytes(site, origin)
  await reading.promise
  await releases.change(auth, { action: 'withdraw', site, revision: 2 }, null)
  bytes.resolve(Buffer.from('<html>one</html>'))
  await expect(pending).rejects.toMatchObject({ status: 404 })
  expect(releases.list(auth, origin)[0]?.active).toBeNull()
  await releases.change(auth, { ...publish, revision: 3 }, origin)
  vi.spyOn(directory, 'enrolledMember').mockReturnValue({ member: auth(), generation: 2 })
  await expect(releases.publicBytes(site, origin)).rejects.toMatchObject({ status: 404 })
  expect(releases.list(auth, origin)[0]?.active).toBeNull()
})

it('resumes a committed retention intent after a derived index outage, preserving other organizations', async () => {
  const f = await fixture(), old = randomUUID(), retained = randomUUID()
  await f.objects.upload(() => actor('north', 'sam'), old, Buffer.from('expires'))
  await f.objects.upload(() => actor('south', 'lee'), retained, Buffer.from('keep'))
  const rows = f.db.table('objects')
  for (const [key, row] of rows.entries()) await rows.put(key, { ...row, createdAt: 1 })
  const purge = vi.fn(async (_org: string, _id: string) => {}).mockRejectedValueOnce(new Error('index unavailable'))
  const settings = { days: (org: string) => org === 'north' ? 1 : null, purge }
  await expect(f.objects.recover('private', settings)).rejects.toThrow('index unavailable')
  expect(() => f.objects.metadata(actor('north', 'sam'), old)).toThrow()
  expect(f.bucket.remove).not.toHaveBeenCalled()
  await f.objects.recover('private', { ...settings, days: () => null })
  expect(purge.mock.calls).toEqual([['north', old], ['north', old]])
  expect(f.bucket.remove).toHaveBeenCalledTimes(1)
  expect(await f.objects.download(() => actor('south', 'lee'), retained)).toEqual(Buffer.from('keep'))
})

it('clears inactive publication and catalog indexes while preserving unrelated versions and package reservations', async () => {
  const f = await fixture(), id = randomUUID(), keep = randomUUID(), name = '@workplace/check', hash = '1'.repeat(64)
  f.ctx.provide('storageDomain', f.facility)
  const sites = await f.facility.open(publicationDomain), catalog = await f.facility.open(catalogDomain)
  const siteRows = sites.table('sites'), archives = catalog.table('releases')
  const site = randomUUID() as Parameters<typeof siteRows.get>[0]
  const release = JSON.stringify(['north', name, '1.0.0']) as Parameters<typeof archives.get>[0]
  await siteRows.put(site, { org: 'north', owner: 'sam', id: site, title: 'Site', revision: 2,
    versions: [id, keep].map(object => ({ object, sha256: hash })), live: { object: id, generation: 0, origin: 'https://example.org' } })
  await archives.put(release, { org: 'north', owner: 'sam', generation: 0, object: id, sha256: hash, title: 'Archive', category: 'skill',
    manifest: { name, version: '1.0.0', engines: { dsh: '>=0.1' }, dsh: { bundle: { patch: './cordis.yml' } } },
    integrity: hash, state: 'published', reviewer: 'ada', publishedAt: 1 })
  await catalog.close()
  await sites.close()
  await purgeObjectReferences(f.ctx, 'north', id)
  await purgeObjectReferences(f.ctx, 'north', id)
  const result = (await f.facility.open(publicationDomain)).table('sites').get(site)
  expect(result).toMatchObject({ live: null, revision: 3, versions: [{ object: keep, sha256: hash }] })
  expect((await f.facility.open(catalogDomain)).table('releases').get(release)).toEqual({
    state: 'retired', org: 'north', owner: 'sam', category: 'skill', manifest: { name, version: '1.0.0' },
  })
})
