/** Company roles and enrollment-bound grants stored with the identity ledger. */
import { z } from 'zod'
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Private-console permissions whose owners enforce the selected management scope. */
export const rolePermission = z.string().regex(/^(?:[a-z][a-z0-9-]*|app\.[a-z][a-z0-9-]*)\.(?:read|write|export|admin)$/u)
/** One server-enforced administrative action. */
export type RolePermission = z.infer<typeof rolePermission>
/** Company-local immutable role identifier. */
export const roleId = z.uuidv4().transform(value => value as Branded<'WorkplaceRoleId'>)
const bindingId = z.uuidv4().transform(value => value as Branded<'WorkplaceRoleBindingId'>)
const subject = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/u)
/** Department scopes include descendants; own scope follows the member's current department. */
export const roleScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }).strict(),
  z.object({ kind: z.literal('own') }).strict(),
  z.object({ kind: z.literal('departments'), departments: z.array(z.uuidv4()).min(1).max(100) }).strict(),
])
/** A role assignment's administrative audience. */
export type RoleScope = z.infer<typeof roleScope>
/** Optional on legacy installations, with no implicit custom authority. */
export const roleState = z.object({
  definitions: z.array(z.object({
    id: roleId,
    org: subject,
    parent: roleId.optional(),
    name: z.string().trim().min(1).max(32).regex(/^[^\p{Cc}]+$/u),
    description: z.string().trim().max(80),
    distribute: z.boolean(),
    permissions: z.array(rolePermission),
  })),
  bindings: z.array(z.object({
    id: bindingId,
    role: roleId,
    org: subject,
    user: subject,
    generation: z.int().nonnegative(),
    scope: roleScope,
    authority: bindingId.optional(),
  })),
})
/** Durable role definitions and assignments. */
export type RoleState = z.infer<typeof roleState>
/** Manage permissions require the matching read permission. */
export const roleDependencies: Readonly<Partial<Record<RolePermission, RolePermission>>> = {
  'members.write': 'members.read',
  'departments.write': 'departments.read',
  'seats.read': 'members.read',
  'seats.write': 'seats.read',
  'seats.export': 'seats.read',
  'members.export': 'members.read',
  'visibility.write': 'visibility.read',
}
