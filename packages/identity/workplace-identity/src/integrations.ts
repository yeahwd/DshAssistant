/** Composition owner for enterprise identity sources and private open applications. */
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import type { Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { IntegrationStore } from './integration-store.ts'
import { integrationDomain, type IntegrationState } from './integration-state.ts'
import { IntegrationVault, IntegrationError, mappedField, type IntegrationLimits } from './integration-security.ts'
import { fieldMapping } from './integration-state.ts'
import { DirectoryReaders } from './directory-source-providers.ts'
import { DirectorySynchronization } from './directory-synchronization.ts'
import { IdentityConnections } from './identity-connections.ts'
import { OpenApplications } from './open-applications.ts'
import { OpenDirectory } from './open-directory.ts'

/** Administrator-visible settings omit encrypted credentials and identity bindings. */
export type IntegrationSnapshot = {
  revision: number
  scheduleUnavailable: boolean
  sources: (Omit<IntegrationState['sources'][number], 'secret' | 'bindings'> & {
    hasSecret: boolean
    boundMembers: number
    boundDepartments: number
  })[]
  auth: (Omit<IntegrationState['auth'][number], 'secret' | 'bindings'> & {
    hasSecret: boolean
    boundMembers: number
  })[]
  workbenches: IntegrationState['workbenches']
  apps: (Omit<IntegrationState['apps'][number], 'secret'> & { hasSecret: boolean })[]
  runs: IntegrationState['runs']
  history: IntegrationState['history']
  providers: ReturnType<DirectoryReaders['list']>
  allowedOrigins: readonly string[]
  origin: string
}

/** Dedicated services share integration persistence while directory ownership stays with its existing services. */
export class WorkplaceIntegrations {
  /** Serialized company configuration and current authority. */
  readonly store: IntegrationStore
  /** Directory reconciliation, receipts and owned schedules. */
  readonly sync: DirectorySynchronization
  /** Identity validation, association and workbench entries. */
  readonly identity: IdentityConnections
  /** Application credentials and OAuth protocol server. */
  readonly applications: OpenApplications
  /** Token-authorized directory operations. */
  readonly api: OpenDirectory
  constructor(
    db: Pick<Domain<typeof integrationDomain>, 'global'>,
    directory: Directory,
    group: GroupOffice,
    vault: IntegrationVault,
    readonly readers: DirectoryReaders,
    readonly limits: IntegrationLimits,
    readonly publicOrigin?: string,
  ) {
    this.store = new IntegrationStore(db, directory)
    this.sync = new DirectorySynchronization(this.store, group, vault, readers, limits)
    this.identity = new IdentityConnections(this.store, group, vault, limits)
    this.applications = new OpenApplications(this.store, group, vault, limits)
    this.api = new OpenDirectory(this.store, group, this.applications)
  }
  /** Read company-owned configuration and bounded history without secrets or authorization tokens.
   * @param token Company administrator.
   * @param org Company.
   * @returns Redacted configuration for the console.
   */
  snapshot(token: string, org: string): IntegrationSnapshot {
    this.store.admin(token, org)
    const state = this.store.read()
    return {
      revision: state.revision,
      scheduleUnavailable: this.sync.scheduleUnavailable,
      sources: state.sources
        .filter(s => s.org === org)
        .map(({ secret, bindings, ...source }) => ({
          ...source,
          hasSecret: !!secret,
          boundMembers: bindings.filter(b => b.kind === 'member').length,
          boundDepartments: bindings.filter(b => b.kind === 'department').length,
        })),
      auth: state.auth
        .filter(s => s.org === org)
        .map(({ secret, bindings, ...source }) => ({ ...source, hasSecret: !!secret, boundMembers: bindings.length })),
      workbenches: state.workbenches.filter(b => b.org === org),
      apps: state.apps.filter(a => a.org === org).map(({ secret, ...app }) => ({ ...app, hasSecret: !!secret })),
      runs: state.runs
        .filter(r => r.org === org)
        .slice(-100)
        .reverse(),
      history: state.history
        .filter(h => h.org === org)
        .slice(-100)
        .reverse(),
      providers: this.readers.list(),
      allowedOrigins: this.limits.allowedOrigins,
      origin: this.applications.origin,
    }
  }
  /** Dispatch a bounded console command to its owning service.
   * @param token Current administrator.
   * @param org Company.
   * @param value JSON command parsed from the protected management form.
   * @returns Saved configuration, preview, receipt or one-time application secret.
   */
  async command(token: string, org: string, value: unknown): Promise<unknown> {
    this.store.admin(token, org)
    const command = z
      .object({
        action: z.string(),
        id: z.string().optional(),
        revision: z.int().nonnegative().optional(),
        payload: z.unknown().optional(),
        mode: z.enum(['full', 'incremental']).optional(),
      })
      .strict()
      .safeParse(value)
    if (!command.success) throw new IntegrationError('invalid-request')
    const cmd = command.data
    switch (cmd.action) {
      case 'snapshot':
        return this.snapshot(token, org)
      case 'save-source':
        return this.sync.save(token, org, cmd.payload)
      case 'remove-source':
        return this.sync.remove(token, org, cmd.id ?? '', cmd.revision ?? -1)
      case 'test-source':
        return this.sync.test(token, org, cmd.id ?? '')
      case 'sync':
        return this.sync.run(token, org, cmd.id ?? '', cmd.mode ?? 'full')
      case 'save-auth':
        return this.identity.save(token, org, cmd.payload)
      case 'remove-auth':
        return this.identity.remove(token, org, cmd.id ?? '', cmd.revision ?? -1)
      case 'save-workbench':
        return this.identity.saveWorkbench(token, org, cmd.payload)
      case 'remove-workbench':
        return this.identity.removeWorkbench(token, org, cmd.id ?? '', cmd.revision ?? -1)
      case 'save-app':
        return this.applications.save(token, org, cmd.payload)
      case 'rotate-app':
        return this.applications.revoke(token, org, cmd.id ?? '', cmd.revision ?? -1)
      case 'remove-app':
        return this.applications.revoke(token, org, cmd.id ?? '', cmd.revision ?? -1, true)
      case 'discover':
        return this.identity.protocols.discover(z.string().parse(cmd.payload))
      case 'mapping-test': {
        const input = z
          .object({ mapping: z.array(fieldMapping).max(8), sample: z.record(z.string(), z.unknown()) })
          .strict()
          .parse(cmd.payload)
        return Object.fromEntries(input.mapping.map(m => [m.target, mappedField(input.sample, m)]))
      }
      default:
        throw new IntegrationError('operation-unavailable')
    }
  }
  /** Start authorization and schedules after the private listener origin is available.
   * @param origin Private listener origin.
   */
  async start(origin: string): Promise<void> {
    await this.applications.start(origin)
    await this.sync.start()
  }
  /** Stop scheduling before listener requests and directory sessions are drained. */
  async quiesce(): Promise<void> {
    await this.sync.stop()
  }
  /** Release provider caches and drain durable writes before storage closes. */
  async stop(): Promise<void> {
    await this.identity.stop()
    await this.store.stop()
  }
}
