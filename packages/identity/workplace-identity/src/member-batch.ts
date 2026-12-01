/** Independently committed member operations with durable retry receipts. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { CompanyRoles } from './roles.ts'

const command = z.object({ requestId: z.uuidv4(), operation: z.enum(['move', 'enable', 'disable', 'delete']), users: z.array(z.string()).min(1), department: z.uuidv4().optional() })
/** Each row rechecks current membership and authority; one failure does not discard earlier successes. */
export class MemberBatch {
  constructor(private readonly directory: Directory, private readonly group: GroupOffice) {}

  /** Apply or retry a selected set of members.
   * @param token Current administrator.
   * @param org Company.
   * @param input Wire operation with a stable retry identifier.
   * @returns Per-member confirmation or redacted failure code.
   */
  async change(token: string, org: string, input: unknown): Promise<{ rows: { user: string; ok: boolean; reason: string }[] }> {
    const parsed = command.safeParse(input); if (!parsed.success) throw new AccessError(400)
    const cmd = parsed.data, roles = new CompanyRoles(this.directory, this.group)
    if (!roles.allows(token, org, 'members.write')) throw new AccessError(403)
    const rows: { user: string; ok: boolean; reason: string }[] = []
    for (const user of new Set(cmd.users)) {
      try {
        if (!roles.allows(token, org, 'members.write', { user })) throw new AccessError(403)
        const hex = createHash('sha256').update(cmd.requestId + ':' + user).digest('hex').slice(0, 32)
        const requestId = [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20)].join('-')
        if (cmd.operation === 'move') {
          if (!cmd.department) throw new AccessError(400)
          await this.group.change(token, org, this.group.hierarchy(org).revision, { action: 'assign', user, department: cmd.department, requestId })
        } else {
          const action = { enable: 'restore', disable: 'revoke', delete: 'close' }[cmd.operation] as 'restore' | 'revoke' | 'close'
          await this.directory.change(token, org, user, action, user, undefined, { id: requestId, fingerprint: createHash('sha256').update(JSON.stringify([cmd.operation, user, cmd.department])).digest('hex') })
        }
        rows.push({ user, ok: true, reason: 'saved' })
      } catch (error) { rows.push({ user, ok: false, reason: error instanceof AccessError ? String(error.status) : 'unconfirmed' }) }
    }
    return { rows }
  }
}
