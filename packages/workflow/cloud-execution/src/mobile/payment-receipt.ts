/** Normalized payment notices submitted by an operator's authenticated adapter. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u)
/** The adapter supplies stable provider and event IDs and amounts in minor units. */
export const paymentNotice = z.strictObject({
  provider: ref, event: ref, order: ref, org: ref, user: ref,
  kind: z.enum(['payment', 'refund']), amountMinor: z.int().positive(), currency: z.string().regex(/^[A-Z]{3}$/u),
})
/** Only the configured local adapter can submit notices. Signatures cover the exact HTTP request bytes.
 * @param secret Dedicated adapter signing key.
 * @param body Original bytes.
 * @param signature Hexadecimal HMAC-SHA256 header.
 * @returns Whether the adapter signature is valid.
 */
export function signedReceipt(secret: Buffer, body: Buffer, signature: string | string[] | undefined): boolean {
  return typeof signature === 'string' && /^[a-f0-9]{64}$/u.test(signature) &&
    timingSafeEqual(createHmac('sha256', secret).update(body).digest(), Buffer.from(signature, 'hex'))
}
