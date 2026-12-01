/** Encrypted Feishu direct-message events and replies to their original conversation. */
import { createDecipheriv, createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { z } from 'zod'
import { JobError } from '../jobs.ts'

const identifier = z.string().regex(/^[-a-zA-Z0-9_]{1,160}$/u)
/** Operator-selectable document tasks supported by the isolated worker. */
export const expertId = z.enum(['document-statistics', 'open-task-lines'])
const route = z
  .object({
    org: identifier,
    user: identifier,
    openId: identifier,
    chatId: identifier,
    expert: expertId,
    additionalExperts: z.array(expertId).optional(),
    attachments: z.boolean(),
  })
  .strict()
/** Operator-owned bot credentials, tenant and pre-authorized private conversations. */
export const channelSettings = z
  .object({
    appId: identifier,
    tenant: identifier,
    encryptKey: z.string().min(1),
    verificationToken: z.string().min(1),
    appSecret: z.string().min(1),
    freshnessSeconds: z.int().positive().max(3600),
    routes: z.array(route),
    apiOrigin: z.url().refine((s) => {
      if (!URL.canParse(s)) return false
      const url = new URL(s)
      return (
        url.origin === s &&
        (s === 'https://open.feishu.cn' || (url.hostname === '127.0.0.1' && url.protocol === 'http:'))
      )
    }),
  })
  .strict()
  .refine(
    s =>
      new Set(s.routes.map(r => r.openId)).size === s.routes.length &&
      new Set(s.routes.map(r => r.chatId)).size === s.routes.length &&
      new Set(s.routes.map(r => JSON.stringify([r.org, r.user]))).size === s.routes.length,
    'Duplicate channel binding',
  )
/** The current operator route and its private credentials. */
export type ChannelSettings = z.infer<typeof channelSettings>
/** Accepted document input is text or a message-scoped attachment. */
export const inputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string().min(1) }),
  z.object({ kind: z.literal('file'), key: identifier }),
])
/** Provider data after signature, tenant, application and conversation checks. */
export interface IncomingDocument {
  message: string
  sender: string
  chat: string
  createdAt: number
  input: z.infer<typeof inputSchema>
}
const envelope = z.object({
  schema: z.literal('2.0'),
  header: z.object({
    token: z.string(),
    app_id: identifier,
    tenant_key: identifier,
    event_type: z.string(),
    event_id: identifier,
  }),
  event: z.unknown(),
})
const messageEvent = z.object({
  sender: z.object({
    sender_type: z.literal('user'),
    sender_id: z.object({ open_id: identifier }),
    tenant_key: identifier,
  }),
  message: z.object({
    chat_type: z.literal('p2p'),
    create_time: z.string().regex(/^\d{13}$/u),
    message_id: identifier,
    chat_id: identifier,
    message_type: z.string(),
    content: z.string(),
  }),
})
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest()
const denied = () => new JobError(403, 'channel-refused')
function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch (_error) {
    throw new JobError(400, 'invalid-message')
  }
}
/** Decode one provider request. URL verification can only echo a challenge authenticated by the encrypted verification token.
 * @param settings Registered Feishu application.
 * @param headers HTTP timestamp, nonce and signature.
 * @param raw Exact wire bytes before JSON parsing.
 * @returns Decrypted challenge, supported private document message, or ignored event.
 */
export function decodeEvent(
  settings: ChannelSettings,
  headers: IncomingHttpHeaders,
  raw: Buffer,
): { challenge: string } | { incoming: IncomingDocument } | null {
  const stamp = headers['x-lark-request-timestamp']
  const nonce = headers['x-lark-request-nonce']
  const signature = headers['x-lark-signature']
  const signed = signature !== undefined || nonce !== undefined || stamp !== undefined
  if (signed) {
    if (
      typeof stamp !== 'string' ||
      !/^\d{10}$/u.test(stamp) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > settings.freshnessSeconds ||
      typeof nonce !== 'string' ||
      !nonce.length ||
      typeof signature !== 'string' ||
      !/^[a-f\d]{64}$/u.test(signature)
    )
      throw denied()
    const expected = createHash('sha256')
      .update(stamp + nonce + settings.encryptKey)
      .update(raw)
      .digest()
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw denied()
  }
  let payload: unknown
  try {
    const encrypted = z.object({ encrypt: z.base64() }).strict().parse(parse(raw))
    const bytes = Buffer.from(encrypted.encrypt, 'base64')
    const decipher = createDecipheriv('aes-256-cbc', sha(settings.encryptKey), bytes.subarray(0, 16))
    payload = parse(Buffer.concat([decipher.update(bytes.subarray(16)), decipher.final()]))
  } catch (_error) {
    throw denied()
  }
  const challenge = z
    .object({
      type: z.literal('url_verification'),
      token: z.string(),
      challenge: z.string().min(1).max(512),
    })
    .safeParse(payload)
  if (challenge.success) {
    if (!timingSafeEqual(sha(challenge.data.token), sha(settings.verificationToken))) throw denied()
    return { challenge: challenge.data.challenge }
  }
  if (!signed) throw denied()
  const event = envelope.parse(payload)
  if (
    event.header.app_id !== settings.appId ||
    event.header.tenant_key !== settings.tenant ||
    !timingSafeEqual(sha(event.header.token), sha(settings.verificationToken))
  )
    throw denied()
  if (event.header.event_type !== 'im.message.receive_v1') return null
  const verified = messageEvent.safeParse(event.event)
  if (!verified.success || verified.data.sender.tenant_key !== settings.tenant) return null
  const { sender, message } = verified.data
  if (!['text', 'file'].includes(message.message_type)) return null
  const content = parse(Buffer.from(message.content))
  let input: IncomingDocument['input']
  if (message.message_type === 'file') {
    const doc = z.object({ file_key: identifier, file_name: z.string() }).parse(content)
    if (!/\.(md|txt|markdown)$/iu.test(doc.file_name)) throw new JobError(415, 'unsupported-attachment')
    input = { kind: 'file', key: doc.file_key }
  } else input = { kind: 'text', text: z.object({ text: z.string().min(1) }).parse(content).text }
  return {
    incoming: {
      message: message.message_id,
      sender: sender.sender_id.open_id,
      chat: message.chat_id,
      createdAt: Number(message.create_time),
      input,
    },
  }
}
/** Provider operations scoped to the authenticated incoming message; outbound recipients cannot be supplied by message text. */
export interface ChannelProvider {
  /** Download the authorized message's file as bounded UTF-8.
   * @param message Original message ID.
   * @param key Message-scoped file key.
   * @param authorize Recheck binding immediately before the external call.
   * @returns Text to analyze.
   */
  attachment(message: string, key: string, authorize: () => void): Promise<string>
  /** Reply once to the original conversation.
   * @param message Original message ID.
   * @param id Durable operation UUID.
   * @param text Verified worker result.
   * @param authorize Recheck binding before sending.
   * @returns Provider-assigned reply message ID.
   */
  reply(message: string, id: string, text: string, authorize: () => void): Promise<string>
}
/** Create a bounded bot API client for a single tenant.
 * @param settings Private app settings.
 * @param limit Maximum accepted attachment size.
 * @param timeoutMs Request deadline.
 * @param stop Abort outstanding requests on unload.
 * @returns Private message attachment and reply operations.
 */
export function feishuProvider(
  settings: ChannelSettings,
  limit: number,
  timeoutMs: number,
  stop: AbortSignal,
): ChannelProvider {
  async function request(path: string, init: RequestInit, max: number) {
    const result = await fetch(settings.apiOrigin + '/open-apis/' + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]),
    })
    if (!result.ok || !result.body) {
      await result.body?.cancel()
      throw new JobError(502, 'provider-unavailable')
    }
    const parts: Buffer[] = []
    let size = 0
    for await (const part of result.body) {
      if ((size += part.byteLength) > max) throw new JobError(413, 'provider-response-too-large')
      parts.push(Buffer.from(part))
    }
    return Buffer.concat(parts)
  }
  const post = (body: object, token?: string) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  })
  async function token() {
    const data = await request(
      'auth/v3/tenant_access_token/internal',
      post({ app_id: settings.appId, app_secret: settings.appSecret }),
      8192,
    )
    return z.object({ code: z.literal(0), tenant_access_token: z.string().min(1) }).parse(parse(data))
      .tenant_access_token
  }
  return {
    async attachment(message, key, authorize) {
      const access = await token()
      authorize()
      const bytes = await request(
        'im/v1/messages/' + message + '/resources/' + key + '?type=file',
        { headers: { authorization: 'Bearer ' + access } },
        limit,
      )
      try {
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
        if (!text.includes('\0')) return text
      } catch (_error) {
        /* Invalid UTF-8 is reported as an unsupported attachment. */
      }
      throw new JobError(415, 'unsupported-attachment')
    },
    async reply(message, id, text, authorize) {
      const access = await token()
      authorize()
      const data = await request(
        'im/v1/messages/' + message + '/reply',
        post({ msg_type: 'text', content: JSON.stringify({ text }), uuid: id }, access),
        65536,
      )
      return z.object({ code: z.literal(0), data: z.object({ message_id: identifier }) }).parse(parse(data)).data
        .message_id
    },
  }
}
