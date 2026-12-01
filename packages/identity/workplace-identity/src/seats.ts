/** Enrollment-bound seat allocation, department policies and blacklist precedence. */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AccessError, type Directory } from './access.ts'
import type { EnterpriseState } from './enterprise-state.ts'
import type { GroupOffice } from './group.ts'
import { indexDepartments, departmentBranch } from './departments.ts'
import { CompanyRoles } from './roles.ts'

type Members = ReturnType<Directory['subjects']>
type Seats = NonNullable<EnterpriseState['seats']>[number]
const command = z.intersection(z.object({ requestId: z.uuidv4(), revision: z.int().nonnegative() }), z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('policy'), department: z.uuidv4(), mode: z.enum(['automatic', 'login']) }),
  z.object({ operation: z.literal('delete-policy'), id: z.uuidv4(), retain: z.boolean() }),
  z.object({ operation: z.literal('delete-policies'), ids: z.array(z.uuidv4()).min(1), retain: z.boolean() }),
  z.object({ operation: z.enum(['grant', 'release', 'block', 'unblock']), users: z.array(z.string()).min(1) }),
]))
/** Seat conflicts have actionable reasons while retaining the reviewed input. */
export class SeatError extends AccessError {
  constructor(readonly reason: 'seatAutomatic' | 'seatBlocked' | 'seatCapacity' | 'seatPolicy') { super(409) }
}
/** Seat integration used inside the directory's serialized transaction. */
export interface DirectorySeats {
  /** Resolve live seat eligibility; undefined preserves the unmigrated ledger.
   * @param user Employee identifier.
   * @returns Eligibility under the current membership and policy.
   */
  eligible(user: string): boolean | undefined
  /** Reconcile grants in the detached ledger before its atomic write.
   * @param ledger Detached ledger to update.
   * @param members Membership after the write.
   * @param login Employee completing a verified login, if any.
   */
  prepare(ledger: EnterpriseState, members: Members, login?: string): void
}
/** Seat policy owner; all mutations share the account directory writer. */
export class CompanySeats implements DirectorySeats {
  constructor(private readonly directory: Directory, private readonly group: Pick<GroupOffice, 'hierarchy' | 'departmentOf' | 'departmentsOf'>) {}

  private departments(ledger: EnterpriseState, org: string, user: string): string[] {
    const person = ledger.people.find(p => p.user === user)
    const existing = this.directory.subjects().some(m => m.org === org && m.user === user && m.status === 'active')
    const generation = existing ? this.directory.enrolledMember(org, user).generation : 0
    const primary = person?.primary?.generation === generation ? person.primary.department
      : existing ? this.group.departmentOf(org, user) : person?.department
    const additional = generation === (person?.departmentGeneration ?? 0) ? person?.otherDepartments ?? [] : []
    return [...new Set([...(primary ? [primary] : []), ...additional])]

  }

  private matches(ledger: EnterpriseState, org: string, user: string, department: string): boolean {
    const branch = departmentBranch(indexDepartments(this.group.hierarchy(org).departments), department)
    return this.departments(ledger, org, user).some(id => branch.has(id))
  }

  private generation(org: string, user: string): number {
    return this.directory.subjects().some(m => m.org === org && m.user === user && m.status === 'active') ? this.directory.enrolledMember(org, user).generation : 0
  }

  private valid(ledger: EnterpriseState, seats: Seats, grant: Seats['grants'][number], members: Members): boolean {
    if (seats.blocked.includes(grant.user) || !members.some(m => m.org === seats.org && m.user === grant.user && m.status === 'active') || grant.generation !== this.generation(seats.org, grant.user)) return false
    return grant.source === 'manual' || seats.policies.some(p => p.id === grant.source && this.matches(ledger, seats.org, grant.user, p.department))
  }

  eligible(user: string): boolean | undefined {
    const ledger = this.directory.enterprise(), member = this.directory.subjects().find(m => m.user === user)
    const seats = ledger.seats?.find(s => s.org === member?.org)
    return seats ? seats.grants.some(g => g.user === user && this.valid(ledger, seats, g, this.directory.subjects())) : undefined
  }

  prepare(ledger: EnterpriseState, members: Members, login?: string): void {
    const before = JSON.stringify(ledger.seats)
    ledger.seats ??= []
    for (const org of new Set(members.map(m => m.org))) {
      let seats = ledger.seats.find(s => s.org === org)
      const active = members.filter(m => m.org === org && m.status === 'active')
      const at = new Date().toISOString()
      if (!seats) {
        seats = { org, policies: [], blocked: [], grants: active.filter((m) => { const p = ledger.people.find(p => p.user === m.user); return p?.entitled ?? !p?.created }).map(m => ({ user: m.user, generation: this.generation(org, m.user), source: 'manual', at })) }
        ledger.seats.push(seats)
      }
      seats.grants = seats.grants.filter((g, i, all) => this.valid(ledger, seats, g, members) &&
        all.findIndex(other => other.user === g.user && other.source === g.source && other.generation === g.generation) === i)
      const assigned = new Set(seats.grants.map(g => g.user)), limit = ledger.limits.find(l => l.org === org)?.seats
      for (const policy of seats.policies) {
        for (const member of active) {
          if (seats.blocked.includes(member.user) || (policy.mode === 'login' && login !== member.user) || !this.matches(ledger, org, member.user, policy.department) || seats.grants.some(g => g.user === member.user && g.source === policy.id)) continue
          if (!assigned.has(member.user) && limit !== undefined && assigned.size >= limit) continue
          seats.grants.push({ user: member.user, generation: this.generation(org, member.user), source: policy.id, at })
          assigned.add(member.user)
        }
      }
    }
    if (before !== JSON.stringify(ledger.seats) && ledger.revision === this.directory.enterprise().revision) ledger.revision++
  }

  /** Change a manual grant within a caller-owned member transaction.
   * @param ledger Detached directory ledger.
   * @param org Company.
   * @param user Employee.
   * @param grant Whether to assign or release.
   */
  manual(ledger: EnterpriseState, org: string, user: string, grant: boolean): void {
    this.prepare(ledger, this.directory.subjects())
    const seats = ledger.seats?.find(s => s.org === org)
    if (!seats) throw new AccessError(400)
    if (grant && seats.blocked.includes(user)) throw new SeatError('seatBlocked')
    if (!grant && seats.grants.some(g => g.user === user && seats.policies.some(p => p.id === g.source && p.mode === 'automatic'))) throw new SeatError('seatAutomatic')
    seats.grants = seats.grants.filter(g => g.user !== user || (grant && g.source !== 'manual'))
    if (grant) seats.grants.push({ user, generation: this.generation(org, user), source: 'manual', at: new Date().toISOString() })
    const limit = ledger.limits.find(l => l.org === org)?.seats
    if (limit !== undefined && new Set(seats.grants.map(g => g.user)).size > limit) throw new SeatError('seatCapacity')
  }

  /** Read allocations and company policies within the administrator's live scope.
   * @param token Current login.
   * @param org Company.
   * @returns Scoped allocations and global policies only for an all-company grant.
   */
  snapshot(token: string, org: string): {
    revision: number
    limit: number | null
    used: number
    full: boolean
    policies: Seats['policies']
    members: { user: string; name: string; departments: string[]; blocked: boolean; grants: Seats['grants'] }[]
    canWrite: boolean
    canExport: boolean
  } {
    const roles = new CompanyRoles(this.directory, this.group)
    if (!roles.allows(token, org, 'seats.read')) throw new AccessError(403)
    const ledger = this.directory.enterprise(); if (!ledger.seats?.some(s => s.org === org)) this.prepare(ledger, this.directory.subjects())
    const seats = ledger.seats?.find(s => s.org === org)
    assert(seats)
    const full = roles.allowsAll(token, org, 'seats.read')
    const members = this.directory.subjects().filter(m => m.org === org && m.status === 'active' && roles.allows(token, org, 'seats.read', { user: m.user })).map(m => ({ user: m.user, name: ledger.people.find(p => p.user === m.user)?.name ?? m.user, departments: this.group.departmentsOf(org, m.user), blocked: seats.blocked.includes(m.user), grants: seats.grants.filter(g => g.user === m.user) }))
    return { revision: ledger.revision, limit: full ? ledger.limits.find(l => l.org === org)?.seats ?? null : null, used: full ? new Set(seats.grants.map(g => g.user)).size : members.filter(m => m.grants.length).length, full, policies: full ? seats.policies : [], members, canWrite: roles.allows(token, org, 'seats.write'), canExport: roles.allows(token, org, 'seats.export') }
  }

  /** Commit an idempotent seat operation and an audit receipt.
   * @param token Current administrator.
   * @param org Company.
   * @param input Wire command with reviewed revision and retry identifier.
   * @returns Durable audit receipt.
   */
  change(token: string, org: string, input: unknown): Promise<{ id: string }> {
    return this.directory.serialize(async () => {
      const parsed = command.safeParse(input); if (!parsed.success) throw new AccessError(400)
      const cmd = parsed.data, roles = new CompanyRoles(this.directory, this.group), ledger = this.directory.enterprise()
      if (!roles.allows(token, org, 'seats.write')) throw new AccessError(403)
      if (!('users' in cmd) && !roles.allowsAll(token, org, 'seats.write')) throw new AccessError(403)
      if ('users' in cmd) for (const user of cmd.users) { this.directory.enrolledMember(org, user); if (!roles.allows(token, org, 'seats.write', { user })) throw new AccessError(403) }
      const actor = this.directory.self(token).user, fingerprint = createHash('sha256').update(JSON.stringify(cmd)).digest('hex')
      const prior = ledger.changes.find(c => c.org === org && c.actor === actor && c.action === 'seats' && c.details?.requestId === cmd.requestId)
      if (prior) { if (prior.details?.fingerprint !== fingerprint) throw new AccessError(409); return { id: prior.id } }
      if (cmd.revision !== ledger.revision) throw new AccessError(409)
      this.prepare(ledger, this.directory.subjects())
      const seats = ledger.seats?.find(s => s.org === org), at = new Date().toISOString()
      assert(seats)
      if (cmd.operation === 'policy') {
        const tree = indexDepartments(this.group.hierarchy(org).departments)
        if (!tree.byId.has(cmd.department)) throw new AccessError(400)
        if (seats.policies.some(p => departmentBranch(tree, p.department).has(cmd.department))) throw new SeatError('seatPolicy')
        seats.policies.push({ id: randomUUID(), department: cmd.department, mode: cmd.mode, at })
      } else if (cmd.operation === 'delete-policy' || cmd.operation === 'delete-policies') {
        const ids = new Set(cmd.operation === 'delete-policy' ? [cmd.id] : cmd.ids)
        if ([...ids].some(id => !seats.policies.some(p => p.id === id))) throw new AccessError(409)
        seats.grants = seats.grants.flatMap(g => !ids.has(g.source) ? [g] : cmd.retain ? [{ ...g, source: 'manual' as const }] : [])
        seats.policies = seats.policies.filter(p => !ids.has(p.id))
      } else for (const user of new Set(cmd.users)) {
        if (cmd.operation === 'block') { seats.blocked = [...new Set([...seats.blocked, user])]; seats.grants = seats.grants.filter(g => g.user !== user) }
        else if (cmd.operation === 'unblock') seats.blocked = seats.blocked.filter(u => u !== user)
        else this.manual(ledger, org, user, cmd.operation === 'grant')
      }
      this.prepare(ledger, this.directory.subjects())
      const limit = ledger.limits.find(l => l.org === org)?.seats
      if (limit !== undefined && new Set(seats.grants.map(g => g.user)).size > limit) throw new SeatError('seatCapacity')
      const id = randomUUID()
      ledger.changes.push({ id, org, actor, action: 'seats', target: 'users' in cmd ? cmd.users.join(',') : 'department' in cmd ? cmd.department : 'ids' in cmd ? cmd.ids.join(',') : cmd.id, details: { requestId: cmd.requestId, fingerprint }, reason: cmd.operation, time: at, revision: ++ledger.revision })
      await this.directory.saveEnterprise(ledger)
      return { id }
    })
  }
}
