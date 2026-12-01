/** APNs certificate authentication and FCM HTTP v1 with an operator-rotated bearer. */
import { readFile } from 'node:fs/promises'
import { connect, type ClientHttp2Session, type IncomingHttpHeaders } from 'node:http2'
import { isAbsolute } from 'node:path'
import { createSecureContext } from 'node:tls'
import { z } from 'zod'

const path = z.string().refine(isAbsolute)
const duration = z.number().int().positive().max(2147483647)
/** Platform credentials stay on the worker. Retry and transport deadlines belong to its operator. */
export const pushSettings = z
  .object({
    retryMs: duration,
    timeoutMs: duration,
    ios: z
      .object({
        environment: z.enum(['sandbox', 'production']),
        bundleId: z.string().regex(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u),
        certificateFile: path,
        privateKeyFile: path,
      })
      .strict()
      .optional(),
    android: z
      .object({
        projectId: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u),
        accessTokenFile: path,
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(value => value.ios || value.android, 'Select at least one native push provider')

/** Registration values supplied by the OS or Firebase after notification consent. */
export const pushDevice = z.discriminatedUnion('platform', [
  z
    .object({
      platform: z.literal('ios'),
      token: z
        .string()
        .max(4096)
        .regex(/^(?:[a-f0-9]{2})+$/u),
    })
    .strict(),
  z
    .object({
      platform: z.literal('android'),
      token: z
        .string()
        .max(4096)
        .regex(/^[!-~]+$/u),
    })
    .strict(),
])
/** OS registration token. It is never used for task authorization. */
export type PushDevice = z.infer<typeof pushDevice>
/** A provider response distinguishes explicit rejection from an ambiguous network outcome. */
export type PushResult = { state: 'accepted' | 'invalid-device' | 'unknown' } | { state: 'retry'; afterMs: number }
/** One bounded, cancelable call to a push platform. */
export interface PushSender {
  /** Send a generic notification following a final live account check.
   * @param token OS registration.
   * @param id Task UUID.
   * @param signal Ends on expiry, sign-out, replacement or worker disposal.
   * @param authorize Rechecks the original member immediately before handoff.
   * @returns Provider acceptance, explicit retry or uncertain outcome.
   */
  send(token: string, id: string, signal: AbortSignal, authorize: () => void): Promise<PushResult>
  /** Release provider-owned connections. */
  close(): void
}
const resultBody = z.object({
  reason: z.string().optional(),
  error: z.object({ details: z.array(z.object({ errorCode: z.string().optional() })).optional() }).optional(),
})
function outcome(status: number, payload: string, retry: string | undefined): PushResult {
  if (status === 200) return { state: 'accepted' }
  let reason: z.infer<typeof resultBody> | undefined
  try {
    reason = resultBody.safeParse(JSON.parse(payload)).data
  } catch (_invalidResponse) {
    // HTTP status still identifies an explicit rejection.
  }
  if (
    status === 410 ||
    reason?.reason === 'BadDeviceToken' ||
    reason?.error?.details?.some(value => value.errorCode === 'UNREGISTERED')
  )
    return { state: 'invalid-device' }
  const seconds = retry && /^\d+$/u.test(retry) ? Number(retry) * 1000 : 0
  const timestamp = retry && !seconds ? Date.parse(retry) : NaN
  return { state: 'retry', afterMs: Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : seconds }
}
type Settings = z.infer<typeof pushSettings>

async function apns(settings: NonNullable<Settings['ios']>, timeout: number): Promise<PushSender> {
  const [cert, key] = await Promise.all([readFile(settings.certificateFile), readFile(settings.privateKeyFile)])
  const secureContext = createSecureContext({ cert, key, minVersion: 'TLSv1.2' })
  const authority =
    settings.environment === 'production' ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com'
  return apnsSender(settings.bundleId, timeout, () => connect(authority, { secureContext }))
}
/** Send alert requests on the HTTP/2 connection for one application's topic.
 * @param bundleId Authorized APNs topic.
 * @param timeout Per-attempt deadline in milliseconds.
 * @param open Open a connection to the operator's APNs environment.
 * @returns HTTP/2 sender that owns the connection until disposal or GOAWAY.
 */
export function apnsSender(bundleId: string, timeout: number, open: () => ClientHttp2Session): PushSender {
  let client: ClientHttp2Session | undefined
  return {
    async send(token, id, lifetime, authorize) {
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(timeout)])
      signal.throwIfAborted()
      if (!client || client.closed || client.destroyed) {
        const session = open()
        session.on('error', () => {
          session.destroy()
        })
        session.on('goaway', () => {
          session.close()
        })
        client = session
      }
      authorize()
      const active = client
      // An error after sending may follow provider acceptance.
      return new Promise<PushResult>((resolve) => {
        const stream = active.request(
          {
            ':method': 'POST',
            ':path': '/3/device/' + token,
            'apns-topic': bundleId,
            'apns-push-type': 'alert',
            'apns-priority': '10',
            'apns-collapse-id': id,
            'apns-expiration': '0',
          },
          { signal },
        )
        let status = 0,
          payload = '',
          retry: string | undefined
        stream.setEncoding('utf8')
        stream.on('response', (headers: IncomingHttpHeaders) => {
          status = Number(headers[':status'])
          const value = headers['retry-after']
          retry = typeof value === 'string' ? value : undefined
        })
        stream.on('data', (chunk: string) => {
          payload += chunk
        })
        stream.on('error', () => {
          resolve({ state: 'unknown' })
        })
        stream.on('end', () => {
          resolve(status ? outcome(status, payload, retry) : { state: 'unknown' })
        })
        stream.on('close', () => {
          resolve({ state: 'unknown' })
        })
        stream.end(JSON.stringify({ aps: { alert: { 'loc-key': 'TASK_READY' } }, taskId: id }))
      })
    },
    close() {
      client?.destroy()
    },
  }
}
async function readBearer(file: string) {
  const value = (await readFile(file, 'utf8')).trim()
  if (!/^[A-Za-z0-9._~+/=-]+$/u.test(value)) throw new Error('Invalid FCM access token file')
  return value
}
/** Read the operator's short-lived bearer at send time and submit the task ID to FCM.
 * @param settings Firebase project and rotating token file.
 * @param timeout Per-attempt deadline in milliseconds.
 * @param request HTTP client for Google FCM v1.
 * @returns Sender after the private token file has been checked.
 */
export async function fcmSender(
  settings: NonNullable<Settings['android']>,
  timeout: number,
  request: typeof fetch,
): Promise<PushSender> {
  await readBearer(settings.accessTokenFile)
  const url = 'https://fcm.googleapis.com/v1/projects/' + settings.projectId + '/messages:send'
  return {
    async send(token, id, lifetime, authorize) {
      const access = await readBearer(settings.accessTokenFile)
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(timeout)])
      signal.throwIfAborted()
      authorize()
      try {
        const res = await request(url, {
          method: 'POST',
          signal,
          redirect: 'error',
          headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
          body: JSON.stringify({ message: { token, data: { taskId: id }, android: { priority: 'HIGH', ttl: '0s' } } }),
        })
        return outcome(res.status, await res.text(), res.headers.get('retry-after') ?? undefined)
      } catch (_transport) {
        return { state: 'unknown' }
      }
    },
    close() {
      /* Fetch requests are bound to the registration lifetime. */
    },
  }
}
/** Open configured transports, validating their private credential references.
 * @param settings Worker-owned push configuration.
 * @returns Platform transports owned by this worker instance.
 */
export async function pushProviders(settings: Settings): Promise<Partial<Record<PushDevice['platform'], PushSender>>> {
  const providers: Partial<Record<PushDevice['platform'], PushSender>> = {}
  if (settings.ios) providers.ios = await apns(settings.ios, settings.timeoutMs)
  if (settings.android) providers.android = await fcmSender(settings.android, settings.timeoutMs, fetch)
  return providers
}
