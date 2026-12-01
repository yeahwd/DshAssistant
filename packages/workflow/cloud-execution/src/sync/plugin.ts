/** Opt-in sync listener using the server's single Schedule clock and isolated job provider. */
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { Jobs, JobError } from '../jobs.ts'
import { Ledger, mutation, syncDomain } from './ledger.ts'
import { syncPage } from './page.ts'
import type { WorkplaceWorkerSettings } from '../provider.ts'

async function payload(req: IncomingMessage, limit: number) {
  if (req.headers['content-type'] !== 'application/json') throw new JobError(415, 'expected-json')
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(part) || (size += part.length) > limit) throw new JobError(413, 'too-large')
    parts.push(part)
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(parts).toString())
    return value
  } catch (_error) {
    throw new JobError(400, 'invalid-json')
  }
}
const registration = z
  .object({ user: z.string().max(64), key: z.string().min(1).max(4096), name: z.string().trim().min(1).max(200) })
  .strict()
/** Bind the device API and register its durable occurrences with Schedule.
 * @param ctx Scoped host with Schedule and workplace identity.
 * @param jobs Isolated document job owner.
 * @param port Operator-selected loopback port.
 * @param settings Worker request, polling and transfer limits.
 */
export async function mountSync(
  ctx: Context,
  jobs: Jobs,
  port: number,
  settings: WorkplaceWorkerSettings,
): Promise<void> {
  const assets = join(
    dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-cloud-execution/package.json')),
    'assets',
  )
  const [script, shell] = await Promise.all(['sync.mjs', 'sync-shell.mjs'].map(name => readFile(join(assets, name))))
  const db = await ctx.storageDomain.open(syncDomain)
  const ledger = new Ledger(db, ctx.workplace.directory, jobs, settings.pollMs, () => {
    ctx.schedule.deadlinesChanged()
  })
  const pending = new Set<Promise<void>>()
  let stopped = false,
    origin = ''
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (stopped || pending.size >= settings.maxPending) throw new JobError(503, 'busy')
    if (req.headers.host !== origin.slice(7) || (req.headers.origin && req.headers.origin !== origin))
      throw new AccessError(403)
    const u = new URL(req.url ?? '/', origin)
    const json = (data: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(data))
    }
    if (req.method === 'GET' && u.pathname === '/') {
      const lang = (u.searchParams.get('lang') ?? req.headers['accept-language'] ?? 'zh').startsWith('en') ? 'en' : 'zh'
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(syncPage(lang, settings.pollMs))
      return
    }
    if (req.method === 'GET' && (u.pathname === '/client.mjs' || u.pathname === '/sync-shell.mjs')) {
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.end(u.pathname === '/client.mjs' ? script : shell)
      return
    }
    if (req.method === 'POST' && u.pathname === '/devices') {
      const v = registration.parse(await payload(req, settings.maxBodyBytes))
      const session = await ctx.workplace.directory.login(v.user, v.key)
      try {
        json(await ledger.enroll(session, v.name))
      } finally {
        ctx.workplace.directory.logout(session)
      }
      return
    }
    const token = req.headers.authorization?.match(/^Bearer ([0-9a-f-]{36}\.[a-f0-9]{64})$/u)?.[1] ?? ''
    if (req.method === 'GET' && u.pathname === '/changes') {
      const cursor = z.coerce
        .number()
        .int()
        .nonnegative()
        .parse(u.searchParams.get('after') ?? 0)
      json(ledger.pull(token, cursor))
      return
    }
    if (req.method === 'POST' && u.pathname === '/edits') {
      json(await ledger.edit(token, mutation.parse(await payload(req, settings.maxBodyBytes))))
      return
    }
    const [, resource, raw, ...rest] = u.pathname.split('/')
    const id = z.uuidv4().safeParse(raw)
    if (!rest.length && id.success) {
      if (req.method === 'DELETE' && resource === 'devices') {
        await ledger.revoke(token, id.data)
        json({})
        return
      }
      if (req.method === 'GET' && resource === 'results') {
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.end(ledger.result(token, id.data))
        return
      }
    }
    throw new JobError(404, 'missing-resource')
  }
  const server = createServer({ requestTimeout: settings.timeoutMs }, (req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; connect-src 'self'; script-src 'self'; worker-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    )
    const task = handle(req, res).catch((err: unknown) => {
      const status =
        err instanceof AccessError || err instanceof JobError ? err.status : err instanceof z.ZodError ? 400 : 503
      if (status === 503) ctx.logger.warn('Sync operation unavailable; check workplace storage and worker service')
      if (!res.destroyed)
        res
          .writeHead(status, { 'content-type': 'application/json', connection: 'close' })
          .end(JSON.stringify({ error: err instanceof JobError ? err.code : 'sync-refused' }))
    })
    pending.add(task)
    void task.finally(() => pending.delete(task))
  })
  server.setTimeout(settings.timeoutMs, socket => socket.destroy())
  try {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
  } catch (error) {
    await db.close()
    throw error
  }
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Missing sync listener address')
  origin = 'http://127.0.0.1:' + String(addr.port)
  const unregister = ctx.schedule.registerDeadlineSource(async (now) => {
    if (stopped) return undefined
    try {
      return await ledger.drive(now)
    } catch (error) {
      ctx.logger.warn('Cloud occurrence reconciliation deferred: %s', error)
      return Date.now() + settings.pollMs
    }
  })
  ctx.effect(
    () => async () => {
      stopped = true
      unregister()
      const closing = new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        }),
      )
      server.closeAllConnections()
      try {
        await closing
        await Promise.allSettled(pending)
        await ledger.drain()
      } finally {
        await db.close()
      }
    },
    'workplace sync listener and schedule source',
  )
  ctx.provide('workplaceSyncOrigin', origin)
  ctx.logger.info('Workplace sync: %s', origin)
}
