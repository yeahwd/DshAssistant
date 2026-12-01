/** Size-limited JSON input for workplace management requests. */
import type { IncomingMessage } from 'node:http'
import { ObjectError } from './objects.ts'

/** Read one management request.
 * @param req Incoming JSON request.
 * @returns Parsed data for operation-specific validation.
 */
export async function jsonBody(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type'] !== 'application/json') throw new ObjectError(415, 'expected-json')
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(part) || (size += part.length) > 32768) throw new ObjectError(413, 'request-too-large')
    parts.push(part)
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(parts).toString())
    return value
  } catch (_error) {
    throw new ObjectError(400, 'invalid-json')
  }
}
