import { WorkplaceResources } from './resources.ts'
import { resourceDomain } from './resource-state.ts'
import { CompanyRoles } from './roles.ts'
import { DirectoryVisibility } from './visibility.ts'
import { CompanySeats } from './seats.ts'
import { TenantCatalog, tenantConsoleDomain } from './tenant-catalog.ts'
/** Opt-in workplace identity plugin. Its loopback origin exposes only organization resources. */
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { ConnectorView,ConnectorId } from '@deepseek-ai/dsh-connector'
import { mkdir, readFile, rmdir, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Departures } from './departures.ts'
import { Governance, governanceDomain } from './governance.ts'
import { Migration, migrationDomain } from './migration.ts'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { accountsSchema, AccessError, Directory, localAuthenticator, workplaceDomain, type Authenticator } from './access.ts'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-connector'
import { openOidc } from './oidc.ts'
import { WorkplaceModels } from './models.ts'
import { WorkplaceConsolePages } from './console-pages.ts'
import { DesktopDelivery,deliveryDomain } from './delivery.ts'
import { mountUsageReports } from './usage-query.ts'
import { reconciliationDomain, Reconciliation } from './reconciliation.ts'
import { listen } from './http.ts'
import { groupDomain, groupMapping, GroupOffice, type GroupDocumentLibrary, type GroupJobLedger } from './group.ts'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { integrationDomain } from './integration-state.ts'
import { IntegrationVault, type IntegrationLimits } from './integration-security.ts'
import { WorkplaceIntegrations } from './integrations.ts'
import { DirectoryReaders, builtInDirectoryReaders } from './directory-source-providers.ts'

export type { CompanyUsage, GroupDocumentLibrary, GroupJobLedger, OfficeSource, WorkplaceConsoleMember } from './group.ts'
export type { GroupUsageReports } from './usage-query.ts'
export type { WorkerEntry } from './reconciliation.ts'
export { AccessError } from './access.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    workplaceConsolePages: WorkplaceConsolePages
    workplace: { directory: Directory; origin: string; departmentOf?(this:void,org:string,user:string): string | undefined }
    workplaceAuthenticator: Authenticator
    workplaceDirectoryReaders: DirectoryReaders
    workplaceGroupLibrary: GroupDocumentLibrary
    workplaceGroupUsage: GroupJobLedger
  }
}

/** Host-only dependencies. An external adapter must be explicitly selected. */
export const inject = ['storageDomain', 'tools']

/** Settings for this installation's single workplace writer. */
export interface Config {
  /** Absolute path to the local provisioning file. */
  accountsFile: string
  /** Optional absolute path to the group headquarters and company mapping. */
  groupFile?: string
  /** Enable administrator policies for this installation. */
  governed?: boolean
  /** Private OpenID Connect configuration for browser sign-in. */
  oidcFile?: string
  /** Select local access keys or a host-installed identity adapter. */
  identityMode: 'local' | 'adapter' | 'oidc'
  /** Dedicated IPv4 loopback port; zero requests a dynamic port. */
  port: number
  /** Maximum login lifetime in milliseconds. */
  sessionTtlMs: number
  /** Maximum live logins in this process. */
  maxSessions: number
  /** Maximum bytes per inference request. */
  modelBodyBytes?: number
  /** Maximum lifetime of one model call. */
  modelTimeoutMs?: number
  /** Maximum request form size in bytes. */
  maxBodyBytes: number
  /** Explicit upstream origins for identity providers and directory readers. */
  integrationAllowedOrigins?: string[]
  /** HTTPS origin supplied by the deployment's trusted reverse proxy. */
  integrationPublicOrigin?: string
  /** Timeout of one identity upstream request. */
  integrationTimeoutMs?: number
  /** Maximum upstream response size. */
  integrationResponseBytes?: number
  /** Maximum members plus departments in one source read. */
  integrationMaxRows?: number
  /** Interval between checks of persisted synchronization schedules. */
  integrationScheduleTickMs?: number
  /** Maximum pending identity challenge lifetime. */
  integrationAuthTtlMs?: number
  /** Compressed package and expanded resource content limit. */
  resourceMaxBytes?: number
}

/** Loader configuration for credentials, session bounds and the dedicated listener. */
export const Config: z<Config> = z.object({
  groupFile: z.string(), governed: z.boolean().default(false), oidcFile: z.string(),
  accountsFile: z.string().required(), identityMode: z.union(['local', 'adapter', 'oidc']).default('local'),
  port: z.number().step(1).min(0).max(65535).required(),
  sessionTtlMs: z.number().step(1).min(1).max(2147483647).required(),
  modelBodyBytes: z.number().step(1).min(1).max(268435456).default(33554432),
  modelTimeoutMs: z.number().step(1).min(1).max(2147483647).default(300000),
  maxSessions: z.number().step(1).min(1).required(), maxBodyBytes: z.number().step(1).min(1).required(),
  integrationAllowedOrigins: z.array(z.string()).default(['https://accounts.feishu.cn', 'https://login.dingtalk.com', 'https://open.feishu.cn', 'https://oapi.dingtalk.com', 'https://api.dingtalk.com', 'https://qyapi.weixin.qq.com', 'https://graph.microsoft.com', 'https://login.microsoftonline.com', 'https://microsoftgraph.chinacloudapi.cn', 'https://login.chinacloudapi.cn']),
  resourceMaxBytes: z.number().step(1).min(1024).max(16777216).default(4194304),
  integrationPublicOrigin: z.string(),
  integrationTimeoutMs: z.number().step(1).min(1).max(2147483647).default(15000),
  integrationResponseBytes: z.number().step(1).min(1).max(268435456).default(8388608),
  integrationMaxRows: z.number().step(1).min(1).max(100000).default(10000),
  integrationScheduleTickMs: z.number().step(1).min(100).max(2147483647).default(60000),
  integrationAuthTtlMs: z.number().step(1).min(1000).max(3600000).default(300000),
})

/** Mount local organization access while this plugin is enabled.
 * @param ctx Host context.
 * @param config Validated listener, provisioning and session settings.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (config.integrationPublicOrigin) {
    const url = new URL(config.integrationPublicOrigin)
    if (url.protocol !== 'https:' || url.origin !== config.integrationPublicOrigin) throw new Error('integrationPublicOrigin must be an HTTPS origin')
  }
  for (const origin of config.integrationAllowedOrigins ?? []) {
    const url = new URL(origin)
    if (!['https:', 'http:', 'ldaps:', 'ldap:'].includes(url.protocol) || origin !== url.protocol + '//' + url.host || url.username || url.password || ['http:', 'ldap:'].includes(url.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Invalid identity integration origin')
  }
  if (!isAbsolute(config.accountsFile)) throw new Error('accountsFile requires an absolute path')
  const accounts = accountsSchema.parse(JSON.parse(await readFile(config.accountsFile, 'utf8')))
  const external = (): Authenticator => {
    const adapter = ctx.get('workplaceAuthenticator')
    if (!adapter) throw new Error('Selected workplace identity adapter is unavailable')
    return adapter
  }
  if (config.identityMode === 'adapter') external()
  const adapter: Authenticator = config.identityMode === 'local' ? localAuthenticator(accounts)
    : config.identityMode === 'adapter' ? { authenticate: (login, key) => external().authenticate(login, key) }
      : { authenticate: () => Promise.resolve(undefined) }
  const oidc = config.identityMode === 'oidc' ? await openOidc(config.oidcFile, config.maxSessions) : undefined
  if (config.groupFile && (!config.governed || !isAbsolute(config.groupFile))) throw new Error('Group mapping requires governance and an absolute file path')
  const mapping = config.groupFile ? groupMapping.parse(JSON.parse(await readFile(config.groupFile, 'utf8'))) : undefined
  if (mapping && (!mapping.companies.every(company => accounts.some(account => account.org === company.org)) ||
    !mapping.administrators.every(user => accounts.some(account => account.user === user && account.org === mapping.headquarters)) ||
    ![...(mapping.auditors ?? []), ...(mapping.operators ?? [])].every(user =>
      accounts.some(account => account.user === user && mapping.companies.some(company => company.org === account.org))) ||
    !(mapping.delegations ?? []).every(row =>
      accounts.some(account => account.user === row.user && mapping.companies.some(company => company.org === account.org)))))
    throw new Error('Group mapping references an unprovisioned company or headquarters account')
  const models = config.governed ? await WorkplaceModels.open(dshHomePath('workplace-models.json'), mapping) : undefined
  const lock = dshHomePath('.workplace-identity.lock')
  await mkdir(lock, { mode: 0o700 })
  const db = await ctx.storageDomain.open(workplaceDomain).catch(async (error: unknown) => { await rmdir(lock); throw error })
  let visibility: DirectoryVisibility | undefined
  let seats: CompanySeats | undefined
  let migration: Migration | undefined
  let tenantDb:Domain<typeof tenantConsoleDomain>|undefined
  let companyResources: WorkplaceResources | undefined
  let resourceDb: Domain<typeof resourceDomain> | undefined
  let tenant:TenantCatalog|undefined
  let departures:Departures|undefined
  let governance: Governance | undefined
  let governanceDb: Domain<typeof governanceDomain> | undefined
  let migrationDb: Domain<typeof migrationDomain> | undefined
  const directory:Directory = new Directory(db, adapter, config.sessionTtlMs, config.maxSessions, config.governed,
    (actor, target) => !!mapping && mapping.companies.some(company => company.org === target) &&
      ((actor.org === mapping.headquarters && mapping.administrators.includes(actor.user)) ||
       (mapping.delegations ?? []).some(row => row.user === actor.user && row.org === target && Date.parse(row.expires) > Date.now())),
    (org) => {
      if (!mapping?.companies.some(company => company.org === org)) return undefined
      const base = mapping.baseline
      if (!base) return undefined
      return { ...base, models: base.models === null ? null : [...new Set([...base.models, ...(models?.published(org) ?? [])])] }
    },
    actor => !!mapping?.auditors?.includes(actor.user), (org,user)=>migration?.admits(org,user) ?? !mapping?.migration,
    (org,user)=>!!departures && (departures.assets(org,user).length>0 ||
      departures.bindings(org,user,directory.enrolledMember(org,user).generation).length>0),
    org=>tenant?.preferences(org).sharing ?? true, () => seats, (org, viewer, target) => visibility?.decision(org, viewer, target).visible ?? true, (token, org, user) => !!group && new CompanyRoles(directory, group).allows(token, org, 'members.write', { user }), undefined, (token, org, permission) => !!group && new CompanyRoles(directory, group).allowsAll(token, org, permission, false))
  let server: Awaited<ReturnType<typeof listen>> | undefined
  let groupDb: Domain<typeof groupDomain> | undefined
  let deliveryDb: Domain<typeof deliveryDomain> | undefined
  let delivery: DesktopDelivery | undefined
  let usageDb: Domain<typeof reconciliationDomain> | undefined
  let reconciliation: Reconciliation | undefined
  let group: GroupOffice | undefined
  let integrations: WorkplaceIntegrations | undefined
  let integrationDb: Domain<typeof integrationDomain> | undefined
  async function closeDomains() {
    try {
      await departures?.stop()
      await integrations?.stop()
      await integrationDb?.close()
      await models?.drain()
      await group?.drain()
      await companyResources?.stop()
      await resourceDb?.close()
      await tenantDb?.close()
      await migrationDb?.close()
      await governanceDb?.close()
      await deliveryDb?.close()
      await usageDb?.close()
      await groupDb?.close()
    } finally {
      await db.close()
    }
  }
  try {
    const guard=dshHomePath('workplace-rollout-guard.json')
    let existingGuard:string|undefined
    try { existingGuard=await readFile(guard,'utf8') }
    catch (error) {if (!(error instanceof Error && 'code' in error && error.code==='ENOENT')) throw error}
    if (existingGuard!==undefined && (!mapping?.migration || JSON.parse(existingGuard)!==mapping.migration.deployment))
      throw new Error('Restored workplace requires its matching migration configuration')
    const priorLedger=directory.enterprise()
    if((priorLedger.assets?.length || priorLedger.departures?.some(r=>r.jobs.length || r.assets.length)) && (!mapping || mapping.governance===false)) throw new Error('Company custody and departure receipts require group governance')
    await directory.bootstrap(accounts)
    await models?.freezeCompanyGrants(directory)
    if (directory.governed) {
      groupDb = await ctx.storageDomain.open(groupDomain)
      tenantDb=await ctx.storageDomain.open(tenantConsoleDomain)
      tenant=new TenantCatalog(tenantDb,directory,(org,user)=>group?.departmentOf(org,user),
        (org,id)=>!!group?.hierarchy(org).departments.some(row=>row.id===id),mapping?.partnerApplications??[],
        (org, user) => group?.departmentsOf(org, user) ?? [])
      const logins=new Map(accounts.map(account=>[account.user as string,createHash('sha256').update(JSON.stringify([account.keyDigest,account.passwordHash])).digest('hex')]))
      const views = new AsyncLocalStorage<readonly ConnectorView[]>()
      group = new GroupOffice(groupDb, directory, mapping, () => ({
        loginDigest:user=>logins.get(user) ?? null,
        tenant, departures, governance, migration, delivery, integrations, companyResources,
        reconciliation,
        reports: ctx.get('workplaceUsageReports') ?? undefined,
        models: member => models?.decisions(directory, member) ?? [],
        withConnectorRead: async (work) => {
          if (!mapping?.connectorBindings?.length) return work()
          const current = await ctx
            .get('connectors')
            ?.list()
            .catch(() => [])
          return views.run(current ?? [], work)
        },
        readAction: async (member, id, action, input, current) => {
          const service = ctx.get('connectors')
          if (!service) throw new AccessError(503)
          return service.workplaceRead(id as ConnectorId, action, input, (account) => {
            const generation = directory.enrolledMember(member.org, member.user).generation
            return (
              current() &&
              !!mapping?.connectorBindings?.some(
                b =>
                  b.org === member.org &&
                  b.user === member.user &&
                  b.generation === generation &&
                  b.connector === id &&
                  b.action === action &&
                  b.account === account,
              )
            )
          })
        },
        connectorRead: (member, id, action) => {
          const generation = directory.enrolledMember(member.org, member.user).generation
          const view = views
            .getStore()
            ?.find(item => item.id === id && item.status === 'ready' && !item.revocationPending)
          const identity = view?.identity
          return (
            !!identity &&
            (!identity.expiresAt || identity.expiresAt > Date.now()) &&
            !!mapping?.connectorBindings?.some(
              b =>
                b.user === member.user &&
                b.org === member.org &&
                b.generation === generation &&
                b.connector === id &&
                b.action === action &&
                b.account === identity.accountId &&
                view.operations.some(
                  op => op.name === b.action && !op.write && op.scopes.every(scope => identity.scopes.includes(scope)),
                ),
            )
          )
        },
        library: ctx.get('workplaceGroupLibrary') ?? undefined,
        jobs: ctx.get('workplaceGroupUsage') ?? undefined,
      }))
      resourceDb = await ctx.storageDomain.open(resourceDomain)
      companyResources = new WorkplaceResources(resourceDb, directory, group, config.resourceMaxBytes ?? 4194304)
      visibility = new DirectoryVisibility(directory, group)
      seats = new CompanySeats(directory, group)
      await directory.serialize(() => directory.saveEnterprise(directory.enterprise()))
      if (mapping && mapping.governance !== false) {
        governanceDb=await ctx.storageDomain.open(governanceDomain)
        departures=new Departures(directory,group,()=>{
          const service=ctx.get('connectors')
          return service?{ clear:(id,account,pin)=>service.clearWorkplaceGrant(id as ConnectorId,account,pin),
            pin:(id,account)=>service.workplaceGrant(id as ConnectorId,account),
            revoke:(id,account,fingerprint,exclusive,confirmed)=>
              service.revokeWorkplaceGrant(id as ConnectorId,account,fingerprint,exclusive,confirmed) }:undefined
        },(message)=>{ ctx.logger.error(message) })
        await departures.recover()
        governance=new Governance(governanceDb,directory,group)
        migrationDb=await ctx.storageDomain.open(migrationDomain)
        migration=await Migration.open(migrationDb,directory,group,models)
        if(mapping.migration && existingGuard===undefined) await writeFile(guard,JSON.stringify(mapping.migration.deployment),{ mode:0o600,flag:'wx' })
      } else if (mapping?.migration) throw new Error('Migration requires governance')
      usageDb = await ctx.storageDomain.open(reconciliationDomain)
      reconciliation = new Reconciliation(usageDb, directory, group)
      mountUsageReports(ctx, reconciliation.entries.bind(reconciliation))
      deliveryDb = await ctx.storageDomain.open(deliveryDomain)
      delivery = await DesktopDelivery.open(deliveryDb, directory, group, mapping?.delivery)
      integrationDb = await ctx.storageDomain.open(integrationDomain)
      const vault = await IntegrationVault.open(dshHomePath('workplace-integration.key'))
      const integrationLimits: IntegrationLimits = {
        timeoutMs: config.integrationTimeoutMs ?? 15000, responseBytes: config.integrationResponseBytes ?? 8388608,
        maxRows: config.integrationMaxRows ?? 10000, scheduleTickMs: config.integrationScheduleTickMs ?? 60000,
        authTtlMs: config.integrationAuthTtlMs ?? 300000, maxPending: config.maxSessions,
        allowedOrigins: config.integrationAllowedOrigins ?? [],
      }
      const readers = new DirectoryReaders()
      ctx.provide('workplaceDirectoryReaders', readers)
      for (const [id, provider] of builtInDirectoryReaders(integrationLimits)) ctx.effect(() => readers.register(id, provider))
      integrations = new WorkplaceIntegrations(
        integrationDb, directory, group, vault, readers, integrationLimits, config.integrationPublicOrigin,
      )
    }
    const pages = group ? new WorkplaceConsolePages(directory.permissions) : undefined
    if (pages) {
      ctx.provide('workplaceConsolePages', pages)
      ctx.effect(()=>pages.registerEvidence('identity',org=>({ records:directory.subjects().filter(r=>r.org===org).length })))
      const attempts=reconciliation, releases=delivery
      if (attempts) ctx.effect(()=>pages.registerEvidence('models',org=>attempts.diagnostics(org)))
      if (releases?.settings) ctx.effect(()=>pages.registerEvidence('desktop',org=>releases.diagnostics(org)))
    }
    server = await listen(directory, config.port, config.maxBodyBytes, oidc, group, models, {
      bodyBytes: config.modelBodyBytes ?? 33554432, timeoutMs: config.modelTimeoutMs ?? 300000,
    }, pages)
    if (directory.governed) {
      ctx.provide('modelAdmission', { allows: (session, provider, model) =>
        !/\s/u.test(provider + model) && directory.permits(session, 'models', provider + ' ' + model) })
      ctx.provide('connectorAdmission', { allows: (execution, id) => directory.permits(execution?.agent?.session.id, 'connectors', id) })
    }
    const office = group
    if (office) {
      ctx.effect(() => ctx.tools.register(defineTool({
        name: 'read_department_assistant',
        description: 'List approved department document assistants, or read the current accepted source and revision by distribution ID. Cite the returned document and revision when answering.',
        parameters: { id: { type: 'string' } },
        output: { schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
          render: (_args, result) => [{ type: 'text', text: result.text }] },
        execute: (args, execution) => {
          if (!execution.agent) throw new AccessError(403)
          const actor = directory.agentMember(execution.agent.session.id)
          const read=()=>Promise.resolve({ text: JSON.stringify(args.id ? office.source(actor,args.id) : office.listings(actor)) })
          return office.resources().withConnectorRead?.(read) ?? read()
        },
        presentCall: args => ({ card: 'generic', title: 'Read department assistant', kind: 'other', rawInput: args }),
      }), { when: ({ agent }) => directory.hasAgent(agent.session.id) && office.listings(directory.agentMember(agent.session.id)).length > 0 }), 'department assistant reader')
    }
    ctx.provide('workplace', { directory, origin: server.origin, departmentOf:(org,user) => office?.departmentOf(org,user) })
    if(departures) {
      const service=departures, ready=ctx.get('appReady')
      if(ready)ctx.effect(()=>ready.onReady(()=>{service.dispatch()}))
      else service.dispatch()
    }
    ctx.logger.info('Workplace accounts: %s', server.origin)
    ctx.effect(() => ctx.tools.register(defineTool({
      name: 'read_workplace_roster',
      description: 'Read the current membership visible to the workplace account bound to this task.',
      parameters: {},
      output: { schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } }, render: (_args, result) => [{ type: 'text', text: result.text }] },
      execute: (_args, exec) => {
        if (!exec.agent) throw new AccessError(403)
        return Promise.resolve({ text: JSON.stringify(directory.readForAgent(exec.agent.session.id)) })
      },
      presentCall: () => ({ card: 'generic', title: 'Read organization members', kind: 'other', rawInput: {} }),
    }), { when: ({ agent }) => directory.hasAgent(agent.session.id) }), 'workplace roster tool')
  } catch (error) {
    await integrations?.quiesce()
    await directory.stop()
    await server?.close()
    await closeDomains()
    await rmdir(lock)
    throw error
  }
  ctx.effect(() => async () => {
    await integrations?.quiesce()
    await directory.stop()
    try { await server.close() } finally { await closeDomains(); await rmdir(lock) }
  }, 'workplace listener, sessions and storage')
}
