/** Per-test identity services with private temporary credentials and owned loopback servers. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { onTestFinished } from 'vitest'
import type { KvTable, TableKeyOf, TableValueOf } from '@deepseek-ai/dsh-storage-domain'
import { Directory, accountsSchema, workplaceDomain } from '../src/access.ts'
import { groupDomain, GroupOffice } from '../src/group.ts'
import { CompanyRoles } from '../src/roles.ts'
import {
  integrationDomain,
  directorySource,
  authenticationSource,
  openApplication,
  type IntegrationState,
} from '../src/integration-state.ts'
import { IntegrationVault, type IntegrationLimits } from '../src/integration-security.ts'
import { DirectoryReaders, builtInDirectoryReaders } from '../src/directory-source-providers.ts'
import { WorkplaceIntegrations } from '../src/integrations.ts'
import { listen } from '../src/http.ts'

/** Bind an isolated fixture server and await its owned shutdown.
 * @param handler Test-owned protocol responses.
 * @returns Its allocated loopback origin.
 */
export async function integrationUpstream(handler: RequestListener): Promise<string> {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      }),
    )
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing fixture address')
  return `http://127.0.0.1:${address.port}`
}

/** Build complete integration owners without process-global mocks.
 * @param upstreams Exact origins allowed for owned protocol fixtures.
 * @returns Services, administrative sessions and strict configuration constructors.
 */
export async function integrationFixture(upstreams: string[] = []) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-a2-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  let accounts = structuredClone(workplaceDomain.global.initial),
    ledger: IntegrationState = structuredClone(integrationDomain.global.initial),
    unavailable = false
  const owners: { group?: GroupOffice; service?: WorkplaceIntegrations } = {}
  const directory: Directory = new Directory(
    {
      global: {
        get: () => accounts,
        set: async (value) => {
          accounts = structuredClone(value)
        },
      },
    },
    { local: true, authenticate: async login => login },
    600000,
    128,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (_org, user) => user === 'protected',
    undefined,
    undefined,
    undefined,
    (token, org, user) =>
      !!owners.group && new CompanyRoles(directory, owners.group).allows(token, org, 'members.write', { user }),
  )
  onTestFinished(() => directory.stop())
  await directory.bootstrap(
    accountsSchema.parse(
      ['boss', 'employee', 'protected', 'foreign'].map(user => ({
        user,
        org: user === 'foreign' ? 'south' : 'north',
        role: ['boss', 'foreign'].includes(user) ? 'admin' : 'member',
      })),
    ),
  )
  type Key = TableKeyOf<typeof groupDomain, 'companies'>
  type Value = TableValueOf<typeof groupDomain, 'companies'>
  const records = new Map<Key, Value>()
  const table: KvTable<Key, Value> = {
    get: key => records.get(key),
    keys: () => records.keys(),
    entries: () => records.entries(),
    get size() {
      return records.size
    },
    put: async (key, value) => {
      records.set(key, structuredClone(value))
    },
    delete: async key => records.delete(key),
    deleteMany: async keys => keys.reduce((n, key) => n + Number(records.delete(key)), 0),
    update: async (key, transform) => {
      const value = records.get(key)
      if (!value) throw Error('Missing record')
      const result = transform(value)
      records.set(key, result)
      return result
    },
  }
  const group = new GroupOffice({ table: () => table }, directory, undefined, () => ({
    library: undefined,
    jobs: undefined,
    integrations: owners.service,
  }))
  owners.group = group
  const owner = group,
    boss = directory.openSession('boss'),
    employee = directory.openSession('employee'),
    foreign = directory.openSession('foreign')
  const department = (
    await owner.change(boss, 'north', 0, {
      action: 'department',
      name: 'Engineering',
      requestId: randomUUID(),
    })
  ).id
  await owner.change(boss, 'north', owner.hierarchy('north').revision, {
    action: 'assign',
    user: 'employee',
    department,
    requestId: randomUUID(),
  })
  const limits: IntegrationLimits = {
    allowedOrigins: upstreams,
    timeoutMs: 5000,
    responseBytes: 1048576,
    maxRows: 1000,
    scheduleTickMs: 60000,
    authTtlMs: 300000,
    maxPending: 32,
  }
  const vault = await IntegrationVault.open(join(root, 'integration.key')),
    readers = new DirectoryReaders()
  const disposers = builtInDirectoryReaders(limits).map(([id, reader]) => readers.register(id, reader))
  const service = new WorkplaceIntegrations(
    {
      global: {
        get: () => ledger,
        set: async (value) => {
          if (unavailable) throw Error('Storage unavailable')
          ledger = structuredClone(value)
        },
      },
    },
    directory,
    owner,
    vault,
    readers,
    limits,
  )
  owners.service = service
  const integrations = service
  onTestFinished(async () => {
    await integrations.quiesce()
    await integrations.stop()
    for (const dispose of disposers) dispose()
  })
  const source = (extra: object = {}) =>
    directorySource.parse({
      id: randomUUID(),
      org: 'north',
      name: 'Test directory',
      revision: 1,
      updated: new Date().toISOString(),
      provider: 'bridge',
      enabled: true,
      endpoint: upstreams[0] ?? 'http://127.0.0.1',
      clientId: 'source',
      secret: 'fixture-secret',
      rootDepartment: department,
      mapping: ['userId', 'name', 'username', 'email'].map(target => ({
        target,
        path: target,
        transform: 'string',
        prefix: '',
        suffix: '',
      })),
      deletionLimit: 0,
      departmentDeletionLimit: 0,
      fullIntervalMinutes: 0,
      incrementalIntervalMinutes: 0,
      firstFull: false,
      actor: 'boss',
      actorGeneration: 0,
      bindings: [],
      ...extra,
    })
  const auth = (extra: object = {}) =>
    authenticationSource.parse({
      id: randomUUID(),
      org: 'north',
      name: 'Corporate identity',
      revision: 1,
      updated: new Date().toISOString(),
      provider: 'jwt',
      enabled: true,
      description: '',
      clientId: 'corporate-client',
      secret: '',
      issuer: 'https://identity.example',
      authorizationEndpoint: (upstreams[0] ?? 'http://127.0.0.1') + '/login',
      tokenEndpoint: '',
      userinfoEndpoint: '',
      jwksUri: '',
      publicKey: '',
      scope: 'openid profile',
      tokenAuth: 'basic',
      clockSkewSeconds: 0,
      maxAgeSeconds: 300,
      baseDN: '',
      filter: '',
      rules: [
        [
          {
            target: 'userId',
            path: 'sub',
            transform: 'string',
            prefix: '',
            suffix: '',
          },
        ],
      ],
      unmatched: 'reject',
      department: '',
      mapping: ['userId', 'name', 'username'].map(target => ({
        target,
        path: target,
        transform: 'string',
        prefix: '',
        suffix: '',
      })),
      bindings: [],
      actor: 'boss',
      actorGeneration: 0,
      ...extra,
    })
  const app = (extra: object = {}) =>
    openApplication.parse({
      id: randomUUID(),
      org: 'north',
      name: 'Private app',
      revision: 1,
      updated: new Date().toISOString(),
      created: new Date().toISOString(),
      enabled: true,
      description: '',
      secret: '',
      redirects: [],
      logoutRedirects: [],
      backchannelLogout: '',
      grants: ['client_credentials'],
      scopes: ['openid', 'profile', 'directory.read'],
      accessTtl: 300,
      refreshTtl: 600,
      idTtl: 300,
      directoryScope: { all: false, users: ['employee'], departments: [] },
      visibleTo: { all: true, users: [], departments: [] },
      actor: 'boss',
      actorGeneration: 0,
      ...extra,
    })
  const sourceInput = (value = source()) => {
    const {
      org: _org,
      updated: _updated,
      actor: _actor,
      actorGeneration: _generation,
      bindings: _bindings,
      firstFull: _full,
      cursor: _cursor,
      nextFull: _nextFull,
      nextIncremental: _nextIncremental,
      ...input
    } = value
    return { ...input, revision: 0 }
  }
  const authInput = (value = auth()) => {
    const {
      org: _org,
      updated: _updated,
      actor: _actor,
      actorGeneration: _generation,
      bindings: _bindings,
      ...input
    } = value
    return { ...input, revision: 0 }
  }
  const appInput = (value = app()) => {
    const {
      org: _org,
      updated: _updated,
      created: _created,
      secret: _secret,
      actor: _actor,
      actorGeneration: _generation,
      ...input
    } = value
    return { ...input, revision: 0 }
  }
  const start = async () => {
    const server = await listen(directory, 0, 1048576, undefined, owner)
    onTestFinished(async () => {
      await integrations.quiesce()
      await server.close()
    })
    return server.origin
  }
  return {
    root,
    directory,
    group: owner,
    integrations,
    readers,
    vault,
    limits,
    boss,
    employee,
    foreign,
    department,
    source,
    auth,
    app,
    sourceInput,
    authInput,
    appInput,
    start,
    state: () => structuredClone(ledger),
    reloadAccounts: () => {
      accounts = workplaceDomain.global.schema.parse(JSON.parse(JSON.stringify(accounts)))
    },
    failWrites: (value: boolean) => {
      unavailable = value
    },
  }
}
