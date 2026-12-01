/** Authenticated loopback consumer for durable workplace jobs and private artifacts. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { z } from 'zod'
import type { NativePush } from './mobile/push.ts'
import { mobileRoutes } from './mobile/routes.ts'
import { JobError, requestSchema, type Jobs } from './jobs.ts'
import { digest, type WorkplaceWorkerSettings } from './provider.ts'

async function body(req: IncomingMessage, max: number) {
  if (req.headers['content-type'] !== 'application/json') throw new JobError(415, 'expected-json')
  if (Number(req.headers['content-length']) > max) throw new JobError(413, 'body-too-large')
  const chunks: Buffer[] = []
  let length = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(part) || (length += part.length) > max) throw new JobError(413, 'body-too-large')
    chunks.push(part)
  }
  try {
    return requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch (_error) {
    throw new JobError(400, 'invalid-document-request')
  }
}
const route = /^\/jobs\/([^/]+)(?:\/(result|publish))?$/u
/** Serve job admission, status, cancellation and result retrieval on a private loopback port.
 * @param ctx Host owning current identity and private object services.
 * @param jobs Reconciled job ledger.
 * @param settings Listener and transfer limits.
 * @param assistant Optional private channel and callback routes.
 * @param push Native notification registrations, when configured.
 * @returns Bound origin and listener disposer.
 */
export async function listen(
  ctx: Context,
  jobs: Jobs,
  settings: WorkplaceWorkerSettings,
  assistant?: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  push?: NativePush,
): Promise<{ origin: string; close(): Promise<void> }> {
  const mobile = await mobileRoutes(ctx, jobs, settings, push)
  let origin = '',
    stopping = false
  const pending = new Set<Promise<void>>()
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (stopping || pending.size >= settings.maxPending) throw new JobError(503, 'worker-busy')
    if (req.headers.host !== origin.slice(7) || (req.headers.origin && req.headers.origin !== origin))
      throw new JobError(403, 'origin-refused')
    const url = new URL(req.url ?? '/', origin)
    if (url.origin !== origin) throw new JobError(403, 'origin-refused')
    if (url.pathname === '/mobile' || url.pathname.startsWith('/mobile/')) return mobile(req,res,url)
    if (assistant && /^\/assistant(?:[/?]|$)/u.test(req.url ?? '')) { await assistant(req, res); return }
    const match = route.exec(req.url ?? ''),
      id = z.uuidv4().safeParse(match?.[1])
    if (!id.success) throw new JobError(404, 'job-not-found')
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/u)?.[1] ?? ''
    const auth = () => ctx.workplace.directory.self(token)
    auth()
    const action = match?.[2],
      json = (v: unknown) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(v))
      }
    if (!action && req.method === 'PUT') {
      json(await jobs.submit(auth, id.data, await body(req, settings.maxBodyBytes)))
      return
    }
    if (!action && req.method === 'GET') {
      json(jobs.status(auth(), id.data))
      return
    }
    if (!action && req.method === 'DELETE') {
      json(await jobs.cancel(auth, id.data))
      return
    }
    if (action === 'result' && req.method === 'GET') {
      res.setHeader('content-type', 'text/plain; charset=utf-8')
      res.end(jobs.artifact(auth(), id.data).text)
      return
    }
    if (action === 'publish' && req.method === 'POST') {
      const artifact = jobs.artifact(auth(), id.data),
        url = ctx.workplaceObjectOrigin + '/objects/' + artifact.id
      const options = {
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' },
        redirect: 'error' as const,
        signal: AbortSignal.timeout(settings.timeoutMs),
      }
      let result = await fetch(url, options)
      if (result.status === 404) {
        await result.body?.cancel()
        auth()
        result = await fetch(url, { ...options, method: 'PUT', body: artifact.text })
      }
      if (!result.ok) {
        await result.body?.cancel()
        throw new JobError(503, 'object-reconciliation-required')
      }
      const meta = z
        .object({ id: z.literal(artifact.id), sha256: z.literal(digest(artifact.text)) })
        .safeParse(await result.json())
      if (!meta.success) throw new JobError(409, 'object-reconciliation-required')
      auth()
      json(meta.data)
      return
    }
    throw new JobError(405, 'method-not-allowed')
  }
  const server = createServer({ requestTimeout: settings.timeoutMs }, (req, res) => {
    res.setHeader('cache-control', 'private, no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    const work = handle(req, res).catch((error: unknown) => {
      const known = error instanceof JobError || error instanceof AccessError
      if (!known) ctx.logger.warn('Worker request unavailable; inspect the job ledger and provider connectivity')
      if (res.destroyed) return
      res.writeHead(known ? error.status : 503, { 'content-type': 'application/json', connection: 'close' })
      res.end(
        JSON.stringify({
          error: error instanceof JobError ? error.code : known ? 'access-refused' : 'worker-unavailable',
        }),
      )
    })
    pending.add(work)
    void work.finally(() => pending.delete(work))
  })
  server.setTimeout(settings.timeoutMs, socket => socket.destroy())
  server.listen(settings.port, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Missing worker listener address')
  origin = 'http://127.0.0.1:' + String(addr.port)
  return {
    origin,
    async close() {
      stopping = true
      const closed = new Promise<void>((resolve, reject) =>
        server.close((error) => { if (error) reject(error); else resolve() }),
      )
      server.closeAllConnections()
      await closed
      await Promise.allSettled(pending)
    },
  }
}
