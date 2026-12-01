/** Profile fields and login aliases for administrator-created employees. */
import { z } from 'zod'

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u)
/** Contact and employment metadata stored with the employee's immutable directory subject. */
export const memberDetails = z.object({
  userId: text(32).min(1),
  username: z.string().regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})?$/u),
  phone: z.string().regex(/^(?:\+[1-9]\d{6,14})?$/u),
  email: z.union([z.literal(''), z.email().max(254)]),
  employeeNumber: text(64),
  position: text(64),
  joinedOn: z.union([z.literal(''), z.iso.date()]),
})
/** Validated single-member submission. The request identifier makes an interrupted submission safe to retry. */
export const memberSubmission = memberDetails
  .omit({ userId: true })
  .extend({
    userId: text(32),
    name: text(64).min(1),
    department: z.uuidv4(),
    otherDepartments: z.string().default('').transform(value => value ? value.split(',') : []).pipe(z.array(z.uuidv4())),
    seat: z.enum(['keep', 'grant', 'revoke']).default('keep'),
    requestId: z.uuidv4(),
  })
  .refine(row => !!(row.username || row.email || row.phone), { path: ['username'], message: 'identity-required' })
/** Fields accepted by the single-member creation form. */
export type MemberField = keyof z.infer<typeof memberSubmission>
/** Field failures which the creation form can display beside the retained input. */
export type MemberErrors = Partial<
  Record<MemberField, 'invalid' | 'duplicate' | 'identity-required' | 'department-depth'>
>
/** Compare login identifiers using the same normalization as account lookup.
 * @param value Submitted username, email address or canonical telephone number.
 * @returns Case-insensitive identifier for contact and username lookup.
 */
export function memberAlias(value: string): string {
  return value.trim().toLowerCase()
}
/** Login identifiers explicitly registered on a profile.
 * @param details Optional contact details from the private directory.
 * @returns Nonempty aliases, or none for legacy profiles.
 */
export function memberAliases(details: z.infer<typeof memberDetails> | undefined): string[] {
  return details ? [details.username, details.email, details.phone].filter(Boolean).map(memberAlias) : []
}
