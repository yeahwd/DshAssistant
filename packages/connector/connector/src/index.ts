/** Connection authority shared by tools, direct reads and the owner management UI. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ScheduleRequirementProviderId } from '@deepseek-ai/dsh-schedule'
import type {} from '@deepseek-ai/dsh-schedule'
import { Context, Service } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { Remote, remoteErrorOf, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { CredentialRecord } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-authorization'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { connectorFailure, type ConnectorProvider } from './provider.ts'
import { connectorsDomain } from './spec.ts'
import type { ConnectorAuthorization, ConnectorFailure, ConnectorId, ConnectorAccountId, ConnectorOperationId, ConnectorRecord, ConnectorResult, ConnectorView } from './types.ts'

export type * from './types.ts'
export type * from './provider.ts'
export { connectorFailure } from './provider.ts'
export { connectorsDomain } from './spec.ts'
declare module '@deepseek-ai/cordis' {
  interface Context {
    connectors: Connectors
    /** Trusted session authorization for connector provider operations. */
    connectorAdmission: { allows(execution: ToolRunContext | undefined, id: ConnectorId): boolean }
  }
}

/** Bounds shared by provider calls and retained public results. */
export interface Config {
  /** Require a live authorization provider for every external connector action. */
  requireAdmission?: boolean
  /** Positive per-request time budget in milliseconds. */
  requestTimeoutMs: number
  /** Maximum sanitized tool result size in bytes. */
  maxResultBytes: number
}
const scheduleReference = z.tuple([z.string().min(1), z.string().min(1)])
const scheduleProvider = 'connector' as ScheduleRequirementProviderId

interface Attempt {
  controller: AbortController
  view: ConnectorAuthorization
  done: Promise<void>
  runner?: Promise<void>
  settled: boolean
}
interface Registration {
  provider: ConnectorProvider
  controller: AbortController
  active: Set<Promise<unknown>>
  attempt?: Attempt
  retired: boolean
}

/** Durable connection admission and receipt recovery; credentials remain with their provider. */
export default class Connectors extends TypertRemoteService {
  static inject = ['storageDomain', 'credentials', 'authorization', 'tools', 'approval']
  static Config: Schema<Config> = Schema.object({
    requireAdmission: Schema.boolean().default(false),
    requestTimeoutMs: Schema.number().step(1).min(1).required(),
    maxResultBytes: Schema.number().step(1).min(1).required(),
  })
  private domain!: Domain<typeof connectorsDomain>
  private readonly providers = new Map<ConnectorId, Registration>()
  private tail: Promise<unknown> = Promise.resolve()
  private stopped = false

  constructor(ctx: Context, private readonly config: Config) { super(ctx, 'connectors') }

  protected async* [Service.init]() {
    this.domain = await this.ctx.storageDomain.open(connectorsDomain)
    yield async () => {
      this.stopped = true
      for (const registration of this.providers.values()) {
        registration.retired = true
        registration.controller.abort()
        registration.attempt?.controller.abort()
      }
      await Promise.all([...this.providers.values()].map(registration => this.drain(registration)))
      await this.tail
      await this.domain.close()
    }
    yield this.ctx.on('schedule/requirements', async next => [
      ...await next(),
      ...(await this.list()).flatMap(item => item.status === 'ready' && item.identity !== undefined
        ? [{ provider: scheduleProvider, reference: JSON.stringify([item.id, item.identity.accountId]), label: `${item.title} · ${item.identity.label}` }] : []),
    ])
    yield this.ctx.on('schedule/requirement', async (requirement, next) => {
      if (requirement.provider !== scheduleProvider) return next()
      let value: unknown
      try { value = JSON.parse(requirement.reference) }
      catch (_error: unknown) { throw connectorFailure('invalid') }
      const parsed = scheduleReference.safeParse(value)
      if (!parsed.success) throw connectorFailure('invalid')
      const [rawId, accountId] = parsed.data
      const id = rawId as ConnectorId
      const registration = this.registration(id)
      return this.track(registration, async () => {
        const record = await this.authorized(id, [])
        const identity = registration.provider.identity(record)
        if (identity?.accountId !== accountId) throw connectorFailure('scope')
        return `Connector ${id}; account ${accountId}. Use this account for the scheduled task. External writes still require approval.`
      })
    })

  }
  private get connections() { return this.domain.table('connections') }
  private get operations() { return this.domain.table('operations') }

  /** Register one provider and its explicitly declared tools for the caller's lifetime.
   * @param provider Protocol adapter owning one credential record and action set.
   * @returns Awaitable disposer; outstanding calls settle before its resources may close.
   */
  register(provider: ConnectorProvider): () => Promise<void> {
    if (!/^[a-zA-Z0-9_-]{1,24}$/u.test(provider.id) || provider.actions.some(action => !/^[a-zA-Z0-9_-]{1,24}$/u.test(action.name))) throw connectorFailure('invalid')
    if (this.providers.has(provider.id) || new Set(provider.actions.map(action => action.name)).size !== provider.actions.length) throw connectorFailure('invalid')
    const registration: Registration = { provider, controller: new AbortController(), active: new Set(), retired: false }
    const dispose = this.ctx.effect(function* (this: Connectors) {
      this.providers.set(provider.id, registration)
      yield async () => {
        registration.retired = true; registration.controller.abort(); registration.attempt?.controller.abort()
        await this.drain(registration)
        this.providers.delete(provider.id)
        this.changed(provider.id)
      }
      yield this.ctx.authorization.registerFlow({
        key: provider.credentialKey, label: provider.title, methods: [{ id: 'oauth', label: provider.title }],
        run: (session) => {
          const attempt = registration.attempt
          if (attempt === undefined || registration.retired) return Promise.reject(connectorFailure('unavailable'))
          attempt.runner = provider.authorize(session)
          return attempt.runner
        },
      })
      for (const action of provider.actions) {
        yield this.ctx.tools.register({
          name: toolName(provider.id, action.name), description: action.description, parameters: { ...action.parameters },
          output: { schema: { type: 'object', properties: { value: {}, operationId: { type: 'string' } }, required: ['value'], additionalProperties: false },
            render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
          execute: (args, execution) => this.execute(provider.id, action.name, args, execution),
        })
      }
      this.changed(provider.id)
    }.bind(this), 'connectors.register()')
    return async () => { await dispose() }
  }

  /** Read current metadata without exposing credential payloads.
   * @returns Registered providers plus retained disconnected connection identities.
   */
  @Remote
  async list(): Promise<ConnectorView[]> {
    const ids = new Set([...this.providers.keys(), ...[...this.connections.entries()].map(([id]) => id)])
    return Promise.all([...ids].map(async (id) => {
      const registration = this.providers.get(id)
      const state = this.state(id)
      const provider = registration?.provider
      const identity = provider?.identity(await this.ctx.credentials.readRecord(provider.credentialKey))
      const status = provider === undefined || registration?.retired === true ? 'unavailable' : state.revoked ? 'revoked' : !state.enabled ? 'disabled'
        : identity === undefined ? 'disconnected' : state.authRequired || (identity.expiresAt !== undefined && identity.expiresAt <= Date.now()) ? 'expired' : 'ready'
      return { id, title: provider?.title ?? id, enabled: state.enabled, status, revocationPending: state.revocationPending,
        ...(identity === undefined ? {} : { identity }),
        ...(registration?.attempt === undefined ? {} : { authorization: registration.attempt.view }),
        operations: provider?.actions.map(action => ({ name: action.name, write: action.write, scopes: action.scopes })) ?? [],
        pending: [...this.operations.entries()].map(([, operation]) => operation).filter(operation => operation.connector === id && ['pending', 'unknown'].includes(operation.status)),
      }
    }))
  }

  /** Start a new explicit authorization; no existing record counts as a successful attempt.
   * @param id Registered connection.
   * @returns Once the attempt has been admitted; list supplies progress.
   */
  @Remote
  async connect(id: ConnectorId): Promise<void> {
    await this.tail
    const registration = this.registration(id)
    if (!this.state(id).enabled) throw connectorFailure('disabled')
    if (this.state(id).revocationPending) throw connectorFailure('revoked')
    if (registration.attempt !== undefined && !registration.attempt.settled) throw connectorFailure('invalid')
    const attempt: Attempt = { controller: new AbortController(), view: { phase: 'waiting' }, done: Promise.resolve(), settled: false }
    registration.attempt = attempt
    attempt.done = this.ctx.authorization.begin({ key: registration.provider.credentialKey, signal: attempt.controller.signal,
      interaction: {
        notify: (notice) => { if (!attempt.controller.signal.aborted && notice.url !== undefined) { attempt.view = { phase: 'waiting', url: notice.url }; this.changed(id) } },
        prompt: () => Promise.reject(connectorFailure('invalid')),
      },
    }).then(async (outcome) => {
      if (outcome.status === 'cancelled' || attempt.controller.signal.aborted || registration.retired) attempt.view = { phase: 'cancelled' }
      else {
        await this.write(async () => { const state = this.state(id); if (!state.enabled || registration.retired || attempt.controller.signal.aborted) throw connectorFailure('disabled'); await this.connections.put(id, { ...state, revoked: false, revocationPending: false, authRequired: false }) })
        attempt.view = { phase: 'authorized' }
      }
    }).catch((error: unknown) => { attempt.view = attempt.controller.signal.aborted || failureKind(error) === 'cancelled' ? { phase: 'cancelled' } : { phase: 'failed', failure: failureKind(error) } })
      .then(async () => {
        await Promise.allSettled(attempt.runner === undefined ? [] : [attempt.runner])
        attempt.settled = true
        this.changed(id)
      })
    this.changed(id)
  }

  /** Withdraw the pending attempt and await its provider before permitting another.
   * @param id Registered connection.
   */
  @Remote
  async cancel(id: ConnectorId): Promise<void> {
    const attempt = this.registration(id).attempt
    if (attempt === undefined) return
    attempt.controller.abort()
    await attempt.done
    await Promise.allSettled(attempt.runner === undefined ? [] : [attempt.runner])
  }

  /** Change local admission; disabling aborts outstanding requests without assuming remote rollback.
   * @param id Connection identity.
   * @param enabled New local intent.
   */
  @Remote
  async setEnabled(id: ConnectorId, enabled: boolean): Promise<void> {
    const registration = this.registration(id)
    if (!enabled) { registration.controller.abort(); registration.attempt?.controller.abort() }
    await this.write(async () => { await this.connections.put(id, { ...this.state(id), enabled }) })
    if (enabled && registration.controller.signal.aborted) registration.controller = new AbortController()
    this.changed(id)
  }

  /** Explicitly refresh under the credential store's exclusive lock; never repeat an external write.
   * @param id Enabled, non-revoked connection.
   */
  @Remote
  async refresh(id: ConnectorId): Promise<void> {
    const registration = this.registration(id)
    return this.track(registration, async () => {
      const signal = this.signal(registration)
      this.admit(id)
      if (this.state(id).authRequired) throw connectorFailure('expired')
      try {
        await this.ctx.credentials.modifyRecord(registration.provider.credentialKey, async (record) => {
          this.admit(id); signal.throwIfAborted()
          if (record === undefined) throw connectorFailure('expired')
          const next = await registration.provider.refresh(record, signal)
          signal.throwIfAborted(); this.admit(id)
          return next
        })
      } catch (error) {
        await this.write(async () => { await this.connections.put(id, { ...this.state(id), authRequired: true }) })
        this.changed(id)
        throw error
      }
      this.changed(id)
    })
  }

  /** Block locally before attempting remote revocation; failures retain the grant for an explicit retry.
   * @param id Registered connection.
   */
  @Remote
  async revoke(id: ConnectorId): Promise<void> {
    const registration = this.registration(id)
    registration.controller.abort(); registration.attempt?.controller.abort()
    await this.write(async () => {
      await this.connections.put(id, { enabled: false, revoked: true, revocationPending: true, authRequired: true })
    })
    this.changed(id)
    await this.drain(registration)
    await this.track(registration, async () => {
      const record = await this.ctx.credentials.readRecord(registration.provider.credentialKey)
      if (record !== undefined) {
        await registration.provider.revoke(record, AbortSignal.timeout(this.config.requestTimeoutMs))
        await this.ctx.credentials.deleteRecord(registration.provider.credentialKey)
      }
      await this.write(async () => {
        await this.connections.put(id, { enabled: false, revoked: true, revocationPending: false, authRequired: true })
      })
      this.changed(id)
    })
  }

  /** Pin the provider's current local grant without exporting its credentials.
   * @param id Registered connection.
   * @param account Expected provider account.
   * @returns Opaque grant fingerprint or undefined if the binding cannot be verified.
   */
  async workplaceGrant(id:ConnectorId,account:string):Promise<string|undefined> {
    const { provider }=this.registration(id),record=await this.ctx.credentials.readRecord(provider.credentialKey)
    if(!record || provider.identity(record)?.accountId!==account) return undefined
    return createHash('sha256').update(JSON.stringify(record)).digest('hex')
  }

  /** Request revocation of a pinned grant and persist an explicit provider acknowledgement.
   * @param id Registered connection.
   * @param account Provider account reviewed at departure.
   * @param fingerprint Pinned credential fingerprint.
   * @param exclusive Recheck live binding ownership immediately before dispatch.
   * @param confirmed Persist the provider acknowledgement before local cleanup.
   */
  async revokeWorkplaceGrant(
    id: ConnectorId,
    account: string,
    fingerprint: string,
    exclusive: () => boolean,
    confirmed: (references: string[]) => Promise<void>,
  ): Promise<void> {
    const registration=this.registration(id),provider=registration.provider
    await this.track(registration,async()=>{
      const matches=(record:CredentialRecord)=>provider.identity(record)?.accountId===account &&
        createHash('sha256').update(JSON.stringify(record)).digest('hex')===fingerprint
      const record=await this.ctx.credentials.readRecord(provider.credentialKey)
      if(!record || !matches(record) || !exclusive()) throw connectorFailure('scope')
      const reply=await provider.revoke(record,AbortSignal.timeout(this.config.requestTimeoutMs))
      if (!reply) throw connectorFailure('unknown')
      const secrets=provider.secrets(record)
      const refs = reply.references.filter(ref =>
        /^[A-Za-z0-9._:-]{1,128}$/u.test(ref) && !secrets.some(secret => secret && ref.includes(secret)),
      )
      await confirmed([...new Set(refs)])
    })
  }

  /** Remove a confirmed revoked grant only if the slot still contains the pinned credential.
   * @param id Registered connection.
   * @param account Provider account.
   * @param fingerprint Pinned grant fingerprint.
   * @returns Whether this exact credential was removed.
   */
  async clearWorkplaceGrant(id:ConnectorId,account:string,fingerprint:string):Promise<boolean> {
    const { provider }=this.registration(id)
    const removed=await this.ctx.credentials.deleteMatchingRecord(provider.credentialKey,record=>provider.identity(record)?.accountId===account && createHash('sha256').update(JSON.stringify(record)).digest('hex')===fingerprint)
    this.changed(id)
    return removed
  }
  /** Execute a read through the same admission as model tools; Remote callers cannot request writes.
   * @param id Connection identity.
   * @param action Registered read action.
   * @param input Arguments validated by its provider.
   * @returns Bounded, secret-redacted provider output.
   */
  @Remote
  async read(id: ConnectorId, action: string, input: JsonValue): Promise<ConnectorResult> { return this.execute(id, action, input) }

  /** Read for a server-authorized workplace member using the current provider account.
   * @param id Registered connector.
   * @param name Published read operation.
   * @param input Provider-validated arguments.
   * @param allows Host check for this employee, release, action and verified external account.
   * @returns Bounded, redacted provider result after a final account check.
   */
  async workplaceRead(
    id: ConnectorId,
    name: string,
    input: unknown,
    allows: (account: ConnectorAccountId) => boolean,
  ): Promise<JsonValue> {
    const registration = this.registration(id),
      provider = registration.provider
    const action = provider.actions.find(item => item.name === name && !item.write)
    if (!action) throw connectorFailure('scope')
    return this.track(registration, async () => {
      const signal = this.signal(registration)
      const authorize = async () => {
        this.admit(id)
        const record = await this.authorized(id, action.scopes)
        const identity = provider.identity(record)
        signal.throwIfAborted()
        this.admit(id)
        if (!identity || !allows(identity.accountId)) throw connectorFailure('scope')
        return record
      }
      const args = action.parse(input),
        record = await authorize()
      const value = await provider.execute(name, args, record, signal)
      await authorize()
      return this.publicResult(value, provider.secrets(record))
    })
  }

  /** Execute one provider action after current identity, scope and optional human approval checks.
   * @param id Registered connection.
   * @param name Action name.
   * @param input Untrusted arguments.
   * @param execution Tool authority required for writes; omission permits only reads.
   * @returns Canonical data and a durable receipt for a write; unknown outcomes block later writes.
   */
  async execute(id: ConnectorId, name: string, input: unknown, execution?: ToolRunContext): Promise<ConnectorResult> {
    const registration = this.registration(id)
    const action = registration.provider.actions.find(candidate => candidate.name === name)
    if (action === undefined) throw connectorFailure('invalid')
    const check = () => {
      if (this.config.requireAdmission && !this.ctx.get('connectorAdmission')?.allows(execution, id)) throw connectorFailure('scope')
    }
    check()
    const args = action.parse(input)
    return this.track(registration, async () => {
      const signal = this.signal(registration, execution?.signal)
      this.admit(id)
      let approvedAccount: ConnectorAccountId | undefined
      if (action.write) {
        if (execution?.agent === undefined) throw connectorFailure('approval')
        const grant = await this.authorized(id, action.scopes)
        const account = registration.provider.identity(grant)
        if (account === undefined) throw connectorFailure('expired')
        approvedAccount = account.accountId
        const en = `Allow ${registration.provider.title} to perform ${name} for ${account.label} once?`
        const zh = `允许 ${registration.provider.title} 为 ${account.label} 执行一次 ${name}？`
        const allowed = await this.ctx.approval.request({
          agent: execution.agent, toolName: toolName(id, name), callId: execution.callId, reason: en, displayReason: { en, zh }, signal,
        })
        if (allowed !== 'allowed-once') throw connectorFailure('approval')
      }
      let receipt: ConnectorOperationId | undefined
      const record = await this.write(async () => {
        const current = await this.authorized(id, action.scopes)
        signal.throwIfAborted(); this.admit(id)
        if (action.write) {
          if (registration.provider.identity(current)?.accountId !== approvedAccount) throw connectorFailure('scope')
          if ([...this.operations.entries()].some(([, operation]) => operation.connector === id && ['pending', 'unknown'].includes(operation.status))) throw connectorFailure('unknown')
          receipt = randomUUID() as ConnectorOperationId
          const identity = registration.provider.identity(current)
          if (identity === undefined) throw connectorFailure('expired')
          const target = registration.provider.reconciliationTarget?.(name, args)
          await this.operations.put(receipt, { ...(target ? { target } : {}), id: receipt, connector: id, operation: name, accountId: identity.accountId, status: 'pending', startedAt: Date.now() })
          this.changed(id)
        }
        return current
      })
      try {
        signal.throwIfAborted(); this.admit(id)
        check()
        const value = await registration.provider.execute(name, args, record, signal, receipt)
        const result = this.publicResult(value, registration.provider.secrets(record))
        if (receipt !== undefined) await this.settle(receipt, 'succeeded')
        return receipt === undefined ? { value: result } : { value: result, operationId: receipt }
      } catch (error) {
        const kind = failureKind(error)
        if (receipt !== undefined) {
          await this.settle(receipt, ['expired', 'scope'].includes(kind) ? 'absent' : 'unknown')
          if (!['expired', 'scope'].includes(kind)) throw connectorFailure('unknown')
        }
        throw connectorFailure(kind)
      }
    })
  }

  /** Check the saved write at its provider; never resubmit its request.
   * @param id Durable pending receipt.
   * @returns Confirmed effect, absence or unresolved uncertainty.
   */
  @Remote
  async reconcile(id: ConnectorOperationId): Promise<'succeeded' | 'absent' | 'unknown'> {
    const operation = this.operations.get(id)
    if (operation === undefined) throw connectorFailure('invalid')
    if (operation.status === 'succeeded' || operation.status === 'absent') return operation.status
    const registration = this.registration(operation.connector)
    return this.track(registration, async () => {
      const record = await this.authorized(operation.connector, [])
      if (registration.provider.identity(record)?.accountId !== operation.accountId) throw connectorFailure('scope')
      const status = await registration.provider.reconcile(id, record, this.signal(registration), operation)
      this.admit(operation.connector)
      const current = await this.authorized(operation.connector, [])
      if (registration.provider.identity(current)?.accountId !== operation.accountId) throw connectorFailure('scope')
      await this.settle(id, status)
      return status
    })
  }

  /** Tool names owned by this registration, for expert capability selection.
   * @param id Registered connection.
   * @returns Explicit action tool names.
   */
  toolNames(id: ConnectorId): readonly string[] {
    return this.providers.get(id)?.provider.actions.map(action => toolName(id, action.name)) ?? []
  }

  private state(id: ConnectorId): ConnectorRecord {
    return this.connections.get(id) ?? { enabled: true, revoked: false, revocationPending: false, authRequired: false }
  }
  private registration(id: ConnectorId): Registration {
    const registration = this.providers.get(id)
    if (this.stopped || registration === undefined || registration.retired) throw connectorFailure('unavailable')
    return registration
  }
  private admit(id: ConnectorId): void {
    this.registration(id)
    const state = this.state(id)
    if (state.revoked) throw connectorFailure('revoked')
    if (!state.enabled) throw connectorFailure('disabled')
  }
  private async authorized(id: ConnectorId, scopes: readonly string[]): Promise<CredentialRecord> {
    this.admit(id)
    if (this.state(id).authRequired) throw connectorFailure('expired')
    const provider = this.registration(id).provider
    const record = await this.ctx.credentials.readRecord(provider.credentialKey)
    const identity = provider.identity(record)
    if (record === undefined || identity === undefined || (identity.expiresAt !== undefined && identity.expiresAt <= Date.now())) throw connectorFailure('expired')
    if (scopes.some(scope => !identity.scopes.includes(scope))) throw connectorFailure('scope')
    this.admit(id)
    return record
  }
  private signal(registration: Registration, signal?: AbortSignal): AbortSignal {
    return AbortSignal.any([
      registration.controller.signal, AbortSignal.timeout(this.config.requestTimeoutMs), ...signal === undefined ? [] : [signal],
    ])
  }
  private track<T>(registration: Registration, operation: () => Promise<T>): Promise<T> {
    const pending = operation().catch((error: unknown) => { throw connectorFailure(failureKind(error)) })
    registration.active.add(pending)
    void pending.finally(() => { registration.active.delete(pending) }).catch((_error: unknown) => {
      // The original promise carries the failure to its caller.
    })
    return pending
  }
  private async drain(registration: Registration): Promise<void> {
    await registration.attempt?.done
    await Promise.allSettled([...registration.active, ...registration.attempt?.runner === undefined ? [] : [registration.attempt.runner]])
  }
  private write<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(operation)
    this.tail = pending.catch((_error: unknown) => {
      // The caller receives the failure; later independent writes remain usable.
    })
    return pending
  }
  private async settle(id: ConnectorOperationId, status: 'succeeded' | 'absent' | 'unknown'): Promise<void> {
    await this.write(async () => {
      const operation = this.operations.get(id)
      if (operation === undefined) throw connectorFailure('invalid')
      await this.operations.put(id, { ...operation, status })
      this.changed(operation.connector)
    })
  }
  private publicResult(value: JsonValue, secrets: readonly string[]): JsonValue {
    let json = JSON.stringify(value)
    for (const secret of secrets) if (secret !== '') json = json.split(JSON.stringify(secret).slice(1, -1)).join('[redacted]')
    if (Buffer.byteLength(json) > this.config.maxResultBytes) throw connectorFailure('invalid')
    return JSON.parse(json) as JsonValue
  }
  private changed(id: ConnectorId): void { this.ctx.emit('connectors/changed', id) }
}
function toolName(id: ConnectorId, name: string): string { return `connector__${id}__${name}` }
function failureKind(error: unknown): ConnectorFailure {
  const failure = remoteErrorOf(error)
  return failure?.code === 'connectors/failed' ? failure.details.kind : 'network'
}
