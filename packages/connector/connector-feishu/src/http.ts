/** Bounded Feishu HTTP calls; raw diagnostics never leave the provider. */
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { connectorFailure } from '@deepseek-ai/dsh-connector'

/** Deployment limits shared by token and resource requests. */
export interface HttpLimits {
  requestTimeoutMs: number
  maxResponseBytes: number
}

/** A read may retry once after an explicit Retry-After within the original deadline. Writes are sent once.
 * @param url Administratively selected destination.
 * @param init Request fields, including private credentials.
 * @param signal Owner cancellation.
 * @param limits Complete response and time limits.
 * @returns A buffered response within the configured limit.
 */
export async function request(url: URL | string, init: RequestInit, signal: AbortSignal, limits: HttpLimits): Promise<Response> {
  let response: Response
  try {
    const deadline = Date.now() + limits.requestTimeoutMs
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(limits.requestTimeoutMs)])
    const fetchOnce = () => fetch(url, { ...init, redirect: 'error', signal: bounded })
    response = await fetchOnce()
    if (init.method === 'GET' && response.status === 429) {
      const hint = response.headers.get('retry-after')
      const wait = hint === null ? NaN : /^\d+$/u.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()
      if (Number.isFinite(wait) && Math.max(0, wait) < deadline - Date.now()) {
        await response.body?.cancel()
        await delay(Math.max(0, wait), undefined, { signal: bounded })
        response = await fetchOnce()
      }
    }
  } catch (_error) { throw connectorFailure(signal.aborted ? 'cancelled' : 'network') }
  if (response.status === 429) { await response.body?.cancel(); throw connectorFailure('rate-limited') }
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  if (reader !== undefined) try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > limits.maxResponseBytes) { await reader.cancel(); throw connectorFailure('invalid') }
      chunks.push(part.value)
    }
  } finally { reader.releaseLock() }
  const bytes = Buffer.concat(chunks)
  if (response.status === 401) throw connectorFailure('expired')
  if (response.status === 403) throw connectorFailure('scope')
  if (!response.ok) {
    let data: unknown
    try { data = JSON.parse(bytes.toString()) } catch (_error) { throw connectorFailure('network') }
    classify(data)
    throw connectorFailure('network')
  }
  return new Response(response.status === 204 ? null : bytes, { status: response.status, headers: response.headers })
}

/** Reject explicit Feishu failures, including failures returned with HTTP 200.
 * @param data Parsed untrusted response.
 */
export function classify(data: unknown): void {
  const parsed = z.object({ code: z.number().optional(), error: z.string().optional() }).safeParse(data)
  if (!parsed.success) throw connectorFailure('invalid')
  const { code, error } = parsed.data
  if (error === 'invalid_grant' || code === 99991663 || code === 99991668 || code === 99991677 || code === 20037 || code === 20064 || code === 20073) throw connectorFailure('expired')
  if (code === 99991400) throw connectorFailure('rate-limited')
  if (error === 'invalid_scope' || code === 99991672 || code === 99991679) throw connectorFailure('scope')
  if (error !== undefined || (code !== undefined && code !== 0)) throw connectorFailure('network')
}

/** Validate a configured endpoint before any credential can be sent.
 * @param value Configured URL.
 * @param loopback Whether test-only unencrypted loopback URLs are allowed.
 * @returns Parsed URL without embedded credentials or fragments.
 */
export function endpoint(value: string, loopback: boolean): URL {
  const url = new URL(value)
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) throw connectorFailure('invalid')
  return url
}
