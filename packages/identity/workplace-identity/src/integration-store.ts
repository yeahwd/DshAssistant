/** Serialized integration persistence and audited company authority. */
import { randomUUID } from 'node:crypto'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { AccessError, type Directory } from './access.ts'
import {
  integrationState,
  type IntegrationId,
  type IntegrationState,
  type integrationDomain,
} from './integration-state.ts'

/** Integration mutations publish only after the durable write succeeds. */
export class IntegrationStore {
  private tail = Promise.resolve()
  private stopped = false
  constructor(
    private readonly db: Pick<Domain<typeof integrationDomain>, 'global'>,
    readonly directory: Directory,
  ) {}
  /** Read a detached snapshot for a trusted integration owner.
   * @returns Current validated ledger.
   */
  read(): IntegrationState {
    return structuredClone(this.db.global.get())
  }
  /** Check company administrator authority against live memberships.
   * @param token Current login.
   * @param org Target company.
   * @returns Current employee identifier.
   */
  admin(token: string, org: string): string {
    if (!this.directory.managesCompany(token, org)) throw new AccessError(403)
    return this.directory.self(token).user
  }
  /** Recheck a retained administrative grant before scheduled or application work.
   * @param org Target company.
   * @param actor Consenting administrator.
   * @param generation Membership generation at consent.
   * @returns Temporary internal session; caller must log it out.
   */
  authority(org: string, actor: string, generation: number): string {
    const current = this.directory.subjects().find(m => m.user === actor)
    if (
      !current ||
      current.status !== 'active' ||
      this.directory.enrolledMember(current.org, actor).generation !== generation
    )
      throw new AccessError(403)
    const token = this.directory.openSession(actor)
    try {
      this.admin(token, org)
      return token
    } catch (error) {
      this.directory.logout(token)
      throw error
    }
  }
  /** Serialize a mutation without retaining rejected in-memory writes.
   * @param change Synchronous mutation of a detached ledger.
   * @returns Callback result after persistence.
   */
  write<T>(change: (state: IntegrationState) => T): Promise<T> {
    const result = this.tail.then(async () => {
      if (this.stopped) throw new AccessError(503)
      const next = this.read(),
        value = change(next)
      next.revision++
      await this.db.global.set(integrationState.parse(next))
      return value
    })
    this.tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
  /** Append an audit entry without exposing configuration values or credentials.
   * @param state Mutable transaction ledger.
   * @param org Company.
   * @param actor Authorized administrator or verified subject.
   * @param action Operation name.
   * @param target Opaque changed record.
   */
  audit(state: IntegrationState, org: string, actor: string, action: string, target: string): void {
    state.history.push({
      id: randomUUID() as IntegrationId,
      org,
      actor,
      action,
      target,
      at: new Date().toISOString(),
    })
  }
  /** Drain queued persistence before the domain is closed. */
  async stop(): Promise<void> {
    await this.tail
    this.stopped = true
  }
}
