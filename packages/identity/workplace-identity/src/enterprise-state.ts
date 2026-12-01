/** Private account provisioning and company-scoped administrative records. */
import { z } from 'zod'
import { visibilityRule } from './visibility-state.ts'
import { seatState } from './seat-state.ts'
import { roleState } from './role-state.ts'
import { memberDetails } from './member-profile.ts'

/** Stable account or company identifier accepted on private forms. */
export const accountName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/u)
/** Printable employee names and administrative reasons. */
export const displayName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}]+$/u)
/** Encoded local password verifier. */
export const passwordHash = z.string().regex(/^scrypt-v1:[0-9a-f]{32}:[0-9a-f]{64}$/u)
/** Department-scoped administrative actions. */
export const duties = z.enum(['inspect', 'entitle'])
const profile = z.object({
  user: accountName,
  name: displayName.optional(),
  details: memberDetails.optional(),
  created: z.boolean().optional(),
  department: z.uuidv4().optional(),
  otherDepartments: z.array(z.uuidv4()).optional(),
  departmentGeneration: z.int().nonnegative().optional(),
  primary: z.object({ department: z.union([z.uuidv4(), z.literal('')]), generation: z.int().nonnegative() }).optional(),
  credential: passwordHash.optional(),
  temporary: z.boolean().optional(),
  firstLogin: z.iso.datetime().optional(),
  lastLogin: z.iso.datetime().optional(),
  firstCall: z.iso.datetime().optional(),
  entitled: z.boolean().optional(),
})
const importStatus = z.enum(['new', 'update', 'skip', 'invalid', 'duplicate', 'inactive', 'conflict'])
/** Per-line outcome retained with the import receipt. */
export const importResult = z.object({
  line: z.int().positive(),
  user: z.string(),
  name: z.string(),
  result: importStatus,
})
const asset = z.object({
  org: accountName,
  kind: z.enum(['document', 'assistant']),
  id: z.uuidv4(),
  origin: accountName,
  originGeneration: z.int().nonnegative(),
  custodian: accountName,
  generation: z.int().nonnegative(),
  name: z.string().min(1),
})
const attempt = z.object({
  id: z.uuidv4(),
  by: accountName,
  started: z.iso.datetime(),
  ended: z.iso.datetime().optional(),
  status: z.enum(['sending', 'confirmed', 'failed', 'unknown', 'shared', 'unverified']),
  reason: z.string().optional(),
  references: z.array(z.string()).optional(),
})
const revocation = z.object({
  id: z.uuidv4(),
  assignedTo: accountName.optional(),
  connector: accountName,
  account: z.string(),
  fingerprint: z.string().length(64).optional(),
  cleanup: z.enum(['pending', 'removed', 'absent-or-replaced', 'failed']).optional(),
  status: z.enum(['pending', 'sending', 'confirmed', 'failed', 'unknown', 'shared', 'unverified']),
  attempts: z.array(attempt),
})
const departure = z.object({
  id: z.uuidv4(),
  review: z.string(),
  org: accountName,
  user: accountName,
  generation: z.int().nonnegative(),
  by: accountName,
  responsible: accountName,
  at: z.iso.datetime(),
  successor: accountName.optional(),
  assets: z.array(asset),
  jobs: z.array(revocation),
})
/** Durable enterprise custody for a specific resource and employee enrollment. */
export type CompanyAsset = z.infer<typeof asset>
/** Departure receipt and its independently retryable remote confirmations. */
export type Departure = z.infer<typeof departure>
/** Private identity ledger committed atomically with company membership. */
export const enterpriseSchema = z.object({
  revision: z.int().nonnegative(),
  roles: roleState.optional(),
  seats: z.array(seatState).optional(),
  visibility: z.array(visibilityRule).optional(),
  people: z.array(profile),
  assets: z.array(asset).optional(),
  departures: z.array(departure).optional(),
  delegations: z.array(
    z.object({
      user: accountName,
      org: accountName,
      department: z.uuidv4(),
      descendants: z.boolean(),
      actions: z.array(duties).min(1),
      expires: z.iso.datetime(),
      generation: z.int().nonnegative(),
    }),
  ),
  limits: z.array(z.object({ org: accountName, seats: z.int().nonnegative() })),
  ceilings: z.array(z.object({ org: accountName, routes: z.array(z.string()) })).optional(),
  changes: z.array(
    z.object({
      id: z.uuidv4(),
      org: accountName,
      actor: accountName,
      target: z.string(),
      action: z.string(),
      details: z.record(z.string(), z.string()).optional(),
      imported: z.object({ review: z.string(), fingerprint: z.string(), rows: z.array(importResult) }).optional(),
      reason: z.string(),
      time: z.iso.datetime(),
      revision: z.int().nonnegative(),
    }),
  ),
})
/** Validated company administration data. */
export type EnterpriseState = z.infer<typeof enterpriseSchema>
/** An empty ledger inherits eligibility for existing active members.
 * @returns Fresh private records for an installation. */
export const initialEnterprise = (): EnterpriseState => ({
  revision: 0,
  people: [],
  delegations: [],
  limits: [],
  changes: [],
})
