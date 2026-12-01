/** Execution provider operations for one journaled, non-transferable task lease. */
import { createHash } from 'node:crypto'
import { pushSettings } from './mobile/push-providers.ts'
import { isAbsolute } from 'node:path'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'

const subject = z.string().regex(/^[A-Za-z0-9][\w.-]{0,63}$/u)
const binding = z.object({ openid: z.string().regex(/^[\w-]{1,128}$/u), org: subject, user: subject }).strict()
/** Private deployment settings for one WeChat AppID. Each OpenID identifies one workplace member. */
const wechatSettings = z.object({
  appId: z.string().regex(/^wx[0-9a-f]{16}$/u),
  secretFile: z.string().refine(isAbsolute),
  bindings: z.array(binding),
}).strict().refine(value => new Set(value.bindings.map(b => b.openid)).size === value.bindings.length,
  'Each WeChat OpenID requires a single member binding')

const positive = z.number().int().positive().max(2147483647)
const common = z.object({
  metering: z.object({
    receiptKeyFile: z.string().refine(isAbsolute).optional(),
    priceVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u),
    unitsPerJob: z.int().positive(),
    organizationLimits: z.record(subject, z.int().nonnegative()),
    acceptNewJobs: z.boolean(),
  }).strict().optional(),
  wechat: wechatSettings.optional(),
  nativePush: pushSettings.optional(),
  port: z.number().int().min(0).max(65535),
  pollMs: positive,
  leaseMs: positive,
  timeoutMs: positive,
  maxPending: positive,
  maxBodyBytes: positive.max(65536),
  maxDelaySeconds: z.number().int().nonnegative().max(86400),
})
/** Deployment limits and the selected trusted execution environment. */
export const settingsSchema = z
  .discriminatedUnion('provider', [
    common.extend({ provider: z.literal('adapter') }).strict(),
    common
      .extend({
        provider: z.literal('docker'),
        socketPath: z.string().refine(isAbsolute),
        image: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
        memoryBytes: positive.min(6291456),
        nanoCpus: positive,
        pidsLimit: positive,
        workspaceBytes: positive,
      })
      .strict(),
  ])
  .refine(s => s.pollMs < s.leaseMs, 'Polling must occur within the lease lifetime')
/** Operator settings validated at startup. */
export type WorkplaceWorkerSettings = z.infer<typeof settingsSchema>
/** Opaque identifier for one attempt on a bound workplace provider. */
export type WorkplaceLeaseId = Branded<'WorkplaceLeaseId'>
/** Serialized UUID in the private job ledger and provider labels. */
export const leaseIdSchema = z.uuidv4().transform(id => id as WorkplaceLeaseId)
/** Private dispatch envelope. Providers may use its credential for this attempt only. */
export interface WorkplaceDispatch {
  lease: WorkplaceLeaseId
  secret: string
  text: string
  delaySeconds: number
}
/** Authoritative observation of a provider-owned resource. */
export type WorkplaceWorkerObservation =
  | { state: 'missing' | 'created' | 'lost' }
  | { state: 'running'; startedAt: string }
  | { state: 'exited'; startedAt: string; receipt: string }
/** Provider implementations retain completed output until explicit release. */
export interface ExecutionProvider {
  /** Identify the execution store before interpreting absent resources.
   * @returns Stable environment identifier.
   */
  identity(): Promise<string>
  /** List existing provider resources tagged as workplace attempts, including unstarted containers.
   * @returns Current lease identifiers; the coordinator acts only on its own ledger.
   */
  resources(): Promise<ReadonlySet<WorkplaceLeaseId>>
  /** Create a stopped workspace. An ambiguous response must be reconciled by lease.
   * @param job Private, immutable dispatch request.
   */
  create(job: WorkplaceDispatch): Promise<void>
  /** Inspect a lease without executing work.
   * @param lease Server-generated attempt ID.
   * @returns Resource status and any completion receipt.
   */
  observe(lease: WorkplaceLeaseId): Promise<WorkplaceWorkerObservation>
  /** Start only an existing, never-started workspace.
   * @param lease Server-generated attempt ID.
   */
  start(lease: WorkplaceLeaseId): Promise<void>
  /** Release one verified workspace and all its private resources.
   * @param lease Server-generated attempt ID.
   */
  release(lease: WorkplaceLeaseId): Promise<void>
}
/** SHA-256 for request identity and worker receipt verification.
 * @param value Exact UTF-8 bytes.
 * @returns Lowercase hex digest.
 */
export const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
