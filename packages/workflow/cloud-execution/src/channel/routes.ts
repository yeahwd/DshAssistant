/** Private assistant management and an explicitly routable Feishu callback on the worker listener. */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, isAbsolute } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { JobError, type Jobs } from '../jobs.ts'
import type { WorkplaceWorkerSettings } from '../provider.ts'
import { channelDomain, ChannelGateway } from './gateway.ts'
import { expertId, channelSettings, decodeEvent, feishuProvider } from './feishu.ts'
import { assistantPage } from './page.ts'

async function body(req: IncomingMessage, max: number) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new JobError(415, 'expected-json')
  const parts: Buffer[] = []
  let bytes = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(part) || (bytes += part.length) > max) throw new JobError(413, 'body-too-large')
    parts.push(part)
  }
  return Buffer.concat(parts)
}
/** Open the private receipt store for the opt-in worker assistant.
 * @param ctx Profile organization and storage services.
 * @param file Absolute path of the private Feishu bot settings.
 * @param jobs Existing account-isolated worker.
 * @param limits Worker request and transfer limits.
 * @returns Request handler, serialized reconciliation callback and disposer.
 */
export async function openChannel(ctx: Context, file: string, jobs: Jobs, limits: WorkplaceWorkerSettings): Promise<{
  handle(this: void, req: IncomingMessage, res: ServerResponse): Promise<void>
  tick(this: void): Promise<void>
  abort(): void
  close(): Promise<void>
}> {
  if (!isAbsolute(file)) throw new Error('Channel settings require an absolute file path')
  const source = await readFile(file, 'utf8')
  let raw: unknown
  try {
    raw = JSON.parse(source)
  } catch (_error) {
    throw new Error('Invalid JSON in private channel settings')
  }
  const parsed = channelSettings.safeParse(raw)
  if (!parsed.success) throw new Error('Invalid private channel settings. Check the application, routes and limits.')
  const settings = parsed.data
  const pkg = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-cloud-execution/package.json')
  const script = await readFile(join(dirname(pkg), 'assets/channel.mjs'))
  const db = await ctx.storageDomain.open(channelDomain)
  const stop = new AbortController()
  const provider = feishuProvider(settings, limits.maxBodyBytes, limits.timeoutMs, stop.signal)
  const gateway = new ChannelGateway(
    db,
    ctx.workplace.directory,
    jobs,
    settings,
    provider,
    limits.maxPending,
    limits.maxBodyBytes,
  )
  return {
    tick: () => gateway.tick(),
    abort: () => {
      stop.abort()
    },
    close: () => db.close(),
    async handle(this: void, req: IncomingMessage, res: ServerResponse) {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const json = (value: unknown) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(value))
      }
      if (req.method === 'GET' && url.pathname === '/assistant') {
        res.setHeader(
          'content-security-policy',
          "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
        )
        res.setHeader('content-type', 'text/html; charset=utf-8')
        res.end(
          assistantPage((url.searchParams.get('lang') ?? req.headers['accept-language'] ?? 'zh').startsWith('en')),
        )
        return
      }
      if (req.method === 'GET' && url.pathname === '/assistant/client.mjs') {
        res.setHeader('content-type', 'text/javascript; charset=utf-8')
        res.end(script)
        return
      }
      try {
        if (req.method === 'POST' && url.pathname === '/assistant/events/feishu') {
          const event = decodeEvent(settings, req.headers, await body(req, limits.maxBodyBytes * 2 + 8192))
          if (event && 'incoming' in event) await gateway.receive(event.incoming)
          json(event && 'challenge' in event ? { challenge: event.challenge } : {})
          return
        }
        const d = ctx.workplace.directory
        if (req.method === 'POST' && url.pathname === '/assistant/login') {
          const raw = await body(req, 8192)
          const data = z
            .object({ user: z.string().max(64), key: z.string().max(4096) })
            .strict()
            .parse(JSON.parse(raw.toString()))
          json({ token: await d.login(data.user, data.key) })
          return
        }
        const token = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/u)?.[1] ?? ''
        const auth = () => d.self(token)
        const actor = auth()
        if (req.method === 'GET' && url.pathname === '/assistant/status') json(gateway.view(actor))
        else if (req.method === 'POST' && url.pathname === '/assistant/logout') {
          d.logout(token)
          json({})
        } else if (req.method === 'POST' && ['/assistant/bind', '/assistant/unbind'].includes(url.pathname)) {
          const raw = await body(req, 8192)
          const data = z.strictObject({ expert: expertId.optional() }).parse(raw.length ? JSON.parse(raw.toString()) : {})
          await gateway.bind(auth, url.pathname === '/assistant/bind', data.expert)
          json({})
        } else throw new JobError(404, 'unknown-channel-route')
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof z.ZodError) throw new JobError(400, 'invalid-channel-data')
        throw error
      }
    },
  }
}
