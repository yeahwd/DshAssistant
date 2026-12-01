/** Disposable S3, Docker, workplace identities and collaboration records for a mobile browser. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { boot, keys, objectServer, prepare, query } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

export const libraryName = 'Release checklist.md'
export const amended = 'Review the release checklist with the project owner.\n'
const original = 'Review the release checklist.\n'

async function json(origin, path, token, body) {
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  assert.equal(response.status, 200, path)
  return response.json()
}

async function createDocument(origin, token, name, text) {
  const id = randomUUID()
  const response = await fetch(origin + '/objects/' + id, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' },
    body: Buffer.from(text),
  })
  assert.equal(response.status, 200)
  await json(origin, '/library/share', token, { id, name })
  return id
}

export async function seedLibrary(app) {
  const { token: owner } = await json(app.origin, '/library/login', undefined, { user: 'ada', key: keys.ada })
  const { token: editor } = await json(app.origin, '/library/login', undefined, { user: 'sam', key: keys.sam })
  const id = await createDocument(app.origin, owner, libraryName, original)
  const privateId = await createDocument(app.origin, editor, 'Editor private note.md', 'Private to the editor.\n')
  await json(app.origin, '/library/permission', owner, { owner: 'ada', scope: id, user: 'sam', role: 'editor' })
  const { invites } = await json(app.origin, '/library/index', editor)
  const grant = invites.find((invite) => invite.scope === id)
  assert.ok(grant)
  await json(app.origin, '/library/accept', editor, { invite: grant.invite })
  const suggestion = randomUUID()
  await json(app.origin, '/library/edit', editor, {
    kind: 'suggest',
    owner: 'ada',
    id,
    op: suggestion,
    base: 0,
    text: amended,
  })
  return { id, privateId, suggestion, owner, editor }
}

export async function mobileWorkplace({ pollMs = 120, metering, prepareProfile } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-mobile-workplace-'))
  let app, s3, recoveryRoot
  const close = async () => {
    try {
      await app?.close()
    } finally {
      try {
        await s3?.close()
      } finally {
        await rm(root, { recursive: true, force: true })
        if (recoveryRoot) await rm(recoveryRoot, { recursive: true, force: true })
      }
    }
  }
  try {
    await prepare(
      root,
      process.env.DSH_TEST_WORKER_BUNDLE ??
        fileURLToPath(new URL('../../../../packages/bundle/workplace-worker', import.meta.url)),
    )
    await writeFile(
      join(root, 'worker.json'),
      JSON.stringify({
        provider: 'docker',
        ...(metering ? { metering } : {}),
        socketPath: process.env.DSH_TEST_WORKER_SOCKET,
        image: process.env.DSH_TEST_WORKER_IMAGE,
        port: 0,
        pollMs,
        leaseMs: 30000,
        timeoutMs: 8000,
        maxPending: 12,
        maxBodyBytes: 65536,
        maxDelaySeconds: 60,
        memoryBytes: 33554432,
        nanoCpus: 250000000,
        pidsLimit: 24,
        workspaceBytes: 1048576,
      }),
      { mode: 0o600 },
    )
    if (prepareProfile) await prepareProfile(root)
    s3 = await objectServer(root)
    const start = async () => {
      app = await boot(root, s3.endpoint, undefined, 'workplace-worker')
      if (process.env.DSH_TEST_WORKER_ENTRY) await app.checkWorkerEntry()
    }
    await start()
    return {
      root,
      get app() {
        return app
      },
      close,
      jobs: () => query(root, 'SELECT value FROM u_workplace_jobs_jobs').map((row) => JSON.parse(row.value)),
      objects: () => query(root, 'SELECT value FROM u_workplace_objects_objects').map((row) => JSON.parse(row.value)),
      document: (id) =>
        query(root, 'SELECT value FROM u_workplace_collaboration_documents')
          .map((row) => JSON.parse(row.value))
          .find((row) => row.id === id),
      async restart() {
        await app.close()
        app = undefined
        await start()
      },
      async restorePaused() {
        await app.close()
        app = undefined
        await s3.close()
        s3 = undefined
        const restored = await mkdtemp(join(tmpdir(), 'dsh-metering-restore-'))
        recoveryRoot = restored
        for (const name of ['home', 'objects', 'accounts.json', 'observer.yml', 'worker.json']) {
          await cp(join(root, name), join(restored, name), { recursive: true, verbatimSymlinks: true })
        }
        const overlayFile = join(restored, 'observer.yml')
        const overlay = JSON.parse(await readFile(overlayFile, 'utf8'))
        await writeFile(overlayFile, JSON.stringify(overlay.filter(row => !row.insert?.some(entry => entry.id === 'test-model-meter'))))
        const file = join(restored, 'worker.json'), settings = JSON.parse(await readFile(file, 'utf8'))
        settings.metering.acceptNewJobs = false
        await writeFile(file, JSON.stringify(settings))
        s3 = await objectServer(restored)
        app = await boot(restored, s3.endpoint, undefined, 'workplace-worker')
        return restored
      },
      async restartWithShortLogin() {
        await app.close()
        app = undefined
        const file = join(root, 'observer.yml'),
          overlay = JSON.parse(await readFile(file, 'utf8'))
        overlay.unshift({
          id: 'workplace-identity',
          config: {
            accountsFile: join(root, 'accounts.json'),
            identityMode: 'local',
            port: 0,
            sessionTtlMs: 3000,
            maxSessions: 100,
            maxBodyBytes: 8192,
          },
        })
        await writeFile(file, JSON.stringify(overlay))
        await start()
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}
