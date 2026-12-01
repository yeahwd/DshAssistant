/** Authenticated mobile task submission and account-scoped team library requests. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { JobError, type Jobs } from '../jobs.ts'
import type { WorkplaceWorkerSettings } from '../provider.ts'
import type { NativePush } from './push.ts'
import { pushDevice } from './push-providers.ts'
import { modelUsage } from '../model-usage.ts'
import type {} from '@deepseek-ai/dsh-session-query'
import { paymentNotice, signedReceipt } from './payment-receipt.ts'
import { mobilePage } from './page.ts'
import { openWechat } from './wechat.ts'

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>
const login = z.object({ user: z.string().min(1).max(64), key: z.string().min(1).max(4096) }).strict()
const wechatLogin = login.extend({ code: z.string().min(1).max(512) })
const subject = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/u)
const decision = z
  .object({
    owner: subject,
    id: z.uuidv4(),
    op: z.uuidv4(),
    suggestion: z.uuidv4(),
    accept: z.boolean(),
  })
  .strict()
const documentName = z.string().trim().min(1).max(200)
const filename = documentName.regex(/^[^/\\\p{Cc}]+\.(?:txt|md|markdown)$/iu)
async function requestBytes(req: IncomingMessage, type: string, max: number) {
  if (req.headers['content-type']?.split(';')[0] !== type) throw new JobError(415, 'invalid-media-type')
  if (Number(req.headers['content-length']) > max) throw new JobError(413, 'body-too-large')
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(part) || (size += part.length) > max) throw new JobError(413, 'body-too-large')
    chunks.push(part)
  }
  if (!req.complete) throw new JobError(400, 'incomplete-request')
  return Buffer.concat(chunks, size)
}
async function jsonBody(req: IncomingMessage, max: number) {
  const bytes = await requestBytes(req, 'application/json', max)
  try {
    const parsed: unknown = JSON.parse(bytes.toString('utf8'))
    return parsed
  } catch (_error) {
    throw new JobError(400, 'invalid-json')
  }
}
/** Create the mobile handler for the worker's existing private listener.
 * @param ctx Live account and object services.
 * @param jobs Durable execution ledger.
 * @param settings Poll interval and transfer limits.
 * @param push Optional native device notification service.
 * @returns Same-origin mobile routes.
 */
export async function mobileRoutes(ctx: Context, jobs: Jobs, settings: WorkplaceWorkerSettings, push?: NativePush): Promise<Handler> {
  const root = dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-cloud-execution/package.json'))
  const verifyWechat = settings.wechat && await openWechat(settings.wechat, settings.timeoutMs)
  const receiptKey = settings.metering?.receiptKeyFile && await readFile(settings.metering.receiptKeyFile)
  if (receiptKey !== undefined && (!Buffer.isBuffer(receiptKey) || receiptKey.length < 32)) throw new Error('Payment adapter key must contain at least 32 bytes')
  const client = await readFile(join(root, 'assets/mobile.mjs'))
  return async (req, res, url) => {
    res.setHeader('referrer-policy', 'no-referrer')
    const json = (value: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(value))
    }
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/u)?.[1] ?? ''
    const directory = ctx.workplace.directory
    const auth = () => directory.self(token)
    async function objectRequest(path: string, method = 'GET', content?: Buffer | string): Promise<unknown> {
      auth()
      const response = await fetch(ctx.workplaceObjectOrigin + path, {
        method,
        headers: {
          authorization: 'Bearer ' + token,
          ...(content !== undefined
            ? { 'content-type': typeof content === 'string' ? 'application/json' : 'application/octet-stream' }
            : {}),
        },
        ...(content === undefined ? {} : { body: typeof content === 'string' ? content : new Uint8Array(content) }),
        redirect: 'error',
        signal: AbortSignal.timeout(settings.timeoutMs),
      })
      if (!response.ok) {
        await response.body?.cancel()
        auth()
        throw new JobError(response.status, 'resource-unavailable')
      }
      const value: unknown = await response.json()
      auth()
      return value
    }
    if (req.method === 'GET' && (url.pathname === '/mobile' || url.pathname === '/mobile/')) {
      const lang = (url.searchParams.get('lang') ?? req.headers['accept-language'] ?? 'zh').startsWith('en')
        ? 'en'
        : 'zh'
      res.setHeader(
        'content-security-policy',
        "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      )
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(mobilePage(lang, settings.pollMs, settings.maxBodyBytes, Boolean(settings.metering)))
      return
    }
    if (req.method === 'GET' && url.pathname === '/mobile/client.mjs') {
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.end(client)
      return
    }
    try {
      if (req.method === 'POST' && url.pathname === '/mobile/wechat/login') {
        if (!verifyWechat) throw new JobError(503, 'wechat-unavailable')
        const input = wechatLogin.parse(await jsonBody(req, settings.maxBodyBytes))
        const session = await directory.login(input.user, input.key)
        try {
          await verifyWechat(input.code, directory.self(session))
          const { user, org } = directory.self(session)
          json({ user, org, token: session })
        } catch (error) {
          directory.logout(session)
          throw error
        }
        return
      }
      if (req.method === 'POST' && url.pathname === '/mobile/login') {
        const input = login.parse(await jsonBody(req, settings.maxBodyBytes))
        const session = await directory.login(input.user, input.key)
        const actor = directory.self(session)
        json({ token: session, user: actor.user, org: actor.org })
        return
      }
      if (req.method === 'POST' && url.pathname === '/mobile/usage/payment-events') {
        if (!receiptKey) throw new JobError(404, 'payments-unavailable')
        const bytes = await requestBytes(req, 'application/json', settings.maxBodyBytes)
        if (!signedReceipt(receiptKey, bytes, req.headers['x-dsh-signature'])) throw new JobError(403, 'payment-signature-invalid')
        let notice: unknown
        try { notice = JSON.parse(bytes.toString('utf8')) }
        catch (_error) { throw new JobError(400, 'invalid-payment-json') }
        await jobs.recordPayment(paymentNotice.parse(notice))
        json({ received: true })
        return
      }
      const actor = auth()
      if (settings.metering && url.pathname === '/mobile/usage' && req.method === 'GET') {
        json({
          ...jobs.statement(actor),
          ...(receiptKey ? { payments: jobs.payments(actor) } : {}),
          sessions: directory.usageSessions(token),
        })
        return
      }
      if (settings.metering && url.pathname === '/mobile/usage/model' && req.method === 'GET') {
        const id = directory.usageSessions(token).find(value => value === url.searchParams.get('session'))
        if (!id) throw new JobError(404, 'usage-session-unavailable')
        const reader = ctx.get('sessionQuery')
        if (!reader) throw new JobError(503, 'usage-reader-unavailable')
        const snapshot = await reader.readSession(id)
        auth()
        json({ turns: modelUsage(snapshot) })
        return
      }
      if (settings.metering && url.pathname === '/mobile/usage/refund' && req.method === 'POST') {
        const { owner, id } = z.object({ owner: subject, id: z.uuidv4() }).strict().parse(await jsonBody(req, settings.maxBodyBytes))
        await jobs.refund(auth, owner, id)
        auth()
        json({})
        return
      }
      if (url.pathname === '/mobile/push/device' && (req.method === 'PUT' || req.method === 'DELETE')) {
        const device = pushDevice.parse(await jsonBody(req, settings.maxBodyBytes))
        auth()
        if (req.method === 'PUT') {
          if (!push) throw new JobError(503, 'push-platform-unavailable')
          push.register(token, device)
        } else push?.unregister(token, device)
        json({})
        return
      }
      if (req.method === 'GET' && url.pathname === '/mobile/session') {
        json({ user: actor.user, org: actor.org })
        return
      }
      if (req.method === 'POST' && url.pathname === '/mobile/logout') {
        directory.logout(token)
        json({})
        return
      }
      const cancel = /^\/mobile\/jobs\/([^/]+)\/cancel$/u.exec(url.pathname)
      if (req.method === 'POST' && cancel) {
        const id = z.uuidv4().parse(cancel[1])
        if (!jobs.mobileHistory(actor).some(item => item.id === id)) throw new JobError(404, 'job-not-found')
        json(await jobs.cancel(auth, id))
        return
      }
      if (req.method === 'GET' && url.pathname === '/mobile/jobs') {
        json({ items: jobs.mobileHistory(actor) })
        return
      }
      if (req.method === 'GET' && url.pathname === '/mobile/library') {
        if (!url.searchParams.has('owner') && !url.searchParams.has('id')) {
          json(await objectRequest('/library/index'))
          return
        }
        const owner = subject.parse(url.searchParams.get('owner')),
          id = z.uuidv4().parse(url.searchParams.get('id'))
        json(await objectRequest('/library/document?' + new URLSearchParams({ owner, id }).toString()))
        return
      }
      if (req.method === 'POST' && url.pathname === '/mobile/library/review') {
        const input = decision.parse(await jsonBody(req, settings.maxBodyBytes))
        json(await objectRequest('/library/edit', 'POST', JSON.stringify({ ...input, kind: 'review' })))
        return
      }
      const match = /^\/mobile\/jobs\/([^/]+)$/u.exec(url.pathname)
      if (req.method === 'PUT' && match) {
        const id = z.uuidv4().parse(match[1]),
          name = filename.parse(url.searchParams.get('filename')),
          title = documentName.parse(url.searchParams.get('title'))
        const bytes = await requestBytes(req, 'application/octet-stream', settings.maxBodyBytes)
        let text: string
        try {
          text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
        } catch (_invalidUtf8) {
          throw new JobError(415, 'expected-utf8')
        }
        if (text.includes('\0')) throw new JobError(415, 'expected-utf8')
        const obj = await objectRequest('/objects/' + id, 'PUT', bytes)
        const expected = createHash('sha256').update(bytes).digest('hex')
        if (!z.object({ id: z.literal(id), sha256: z.literal(expected) }).safeParse(obj).success)
          throw new JobError(409, 'input-digest-mismatch')
        const ack = await jobs.submit(auth, id, { text, delaySeconds: 0 }, { title, filename: name })
        auth()
        json(ack)
        return
      }
    } catch (error) {
      if (error instanceof z.ZodError) throw new JobError(400, 'invalid-fields')
      throw error
    }
    throw new JobError(404, 'mobile-route-unavailable')
  }
}
