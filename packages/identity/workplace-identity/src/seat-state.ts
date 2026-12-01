/** Durable department seat sources and exclusions. */
import { z } from 'zod'

/** Company seat grants are deduplicated by employee and tied to an enrollment generation. */
export const seatState = z.object({
  org: z.string(),
  policies: z.array(z.object({ id: z.uuidv4(), department: z.uuidv4(), mode: z.enum(['automatic', 'login']), at: z.iso.datetime() })),
  grants: z.array(z.object({ user: z.string(), generation: z.int().nonnegative(), source: z.union([z.literal('manual'), z.uuidv4()]), at: z.iso.datetime() })),
  blocked: z.array(z.string()),
})
