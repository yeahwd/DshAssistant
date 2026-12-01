/** Persisted company directory visibility rules. */
import { z } from 'zod'

/** A selector includes departments and their descendants, explicit members, or the company root. */
export const directorySelector = z.object({ all: z.boolean(), departments: z.array(z.uuidv4()), users: z.array(z.string()) })
/** Visibility configuration independent of document and model permissions. */
export const visibilityRule = z.object({
  id: z.uuidv4(), org: z.string(), kind: z.enum(['hidden', 'outside', 'all']),
  name: z.string().trim().min(1).max(64), description: z.string().trim().max(240),
  targets: directorySelector, allowed: directorySelector, exempt: directorySelector,
})
