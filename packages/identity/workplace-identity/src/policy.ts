/** Organization-wide admission rules. Null leaves a resource unrestricted and an empty list denies all. */
import { z } from 'zod'

const route = z.string().min(1).max(256).regex(/^\S+$/u)
const list = (item: z.ZodString) => z.array(item).max(256).refine(values => new Set(values).size === values.length).nullable()

/** Validated rules for the next provider dispatch, worker admission and private object retention. */
export const policyRules = z.object({
  connectors: list(route),
  models: list(z.string().max(513).regex(/^\S+ \S+$/u)),
  maxActiveJobs: z.int().min(0).nullable(),
  retentionDays: z.int().min(1).max(36500).nullable(),
}).strict()

/** Revision zero is the initial policy for an organization. */
export const initialPolicy: z.infer<typeof policyRules> & { revision: number } = {
  revision: 0, connectors: [], models: [], maxActiveJobs: null, retentionDays: null,
}
