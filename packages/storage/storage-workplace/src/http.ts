/** Loopback HTTP consumer for private workplace objects. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { ObjectError, type Objects } from './objects.ts'

import type { teamRoutes } from './collaboration/routes.ts'

/** A route served on the verified workplace object origin. */
export type WorkplaceRoutes = (req: IncomingMessage, res: ServerResponse, url: URL, token: string) => Promise<void>

interface Limits { port: number; maxUploadBytes: number; maxConcurrent: number; linkTtlMs: number; timeoutMs: number; pageSize: number }
const pathPattern = /^\/objects\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\/(link|content))?$/u

async function uploadBody(req: IncomingMessage, max: number) {
  if (req.headers['content-type'] !== 'application/octet-stream') throw new ObjectError(415, 'expected-binary-body')
  if (Number(req.headers['content-length']) > max) throw new ObjectError(413, 'object-too-large')
  const parts: Buffer[] = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk)) throw new ObjectError(400, 'invalid-upload')
    length += chunk.length
    if (length > max) throw new ObjectError(413, 'object-too-large')
    parts.push(chunk)
  }
  if (!req.complete) throw new ObjectError(400, 'upload-incomplete')
  return Buffer.concat(parts, length)
}

/** Open the object API after recovery.
 * @param ctx Host providing live workplace identities.
 * @param objects Reconciled storage.
 * @param limits Listener, size, concurrency and lifetime settings.
 * @param collaboration Optional authorized team library routes.
 * @param publication Optional owner-reviewed publication routes.
 * @param catalog Optional versioned distribution and review routes.
 * @returns Bound origin and a disposer that drains admitted work.
 */
export async function listen(
  ctx: Context,
  objects: Objects,
  limits: Limits,
  collaboration?: Awaited<ReturnType<typeof teamRoutes>>,
  publication?: WorkplaceRoutes,
  catalog?: WorkplaceRoutes,
): Promise<{ origin: string; close(): Promise<void> }> {
  const secret = randomBytes(32)
  const pending = new Set<Promise<void>>()
  let origin = '', stopped = false
  function signature(token: string, id: string, expires: string) {
    return createHmac('sha256', secret).update(JSON.stringify([token, id, expires])).digest('hex')
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (stopped || pending.size >= limits.maxConcurrent) throw new ObjectError(503, 'storage-busy')
    if (req.headers.host !== origin.slice(7) || (req.headers.origin && req.headers.origin !== origin)) throw new ObjectError(403, 'origin-refused')
    const url = new URL(req.url ?? '/', origin), match = pathPattern.exec(url.pathname)
    if (url.origin !== origin) throw new ObjectError(404, 'object-not-found')
    const token = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/u)?.[1] ?? ''
    if (catalog && url.pathname.startsWith('/catalog/')) return catalog(req, res, url, token)
    if (publication && (url.pathname === '/publication' || url.pathname.startsWith('/publication/'))) return publication(req, res, url, token)
    if (collaboration && (url.pathname === '/library' || url.pathname.startsWith('/library/'))) return collaboration(req, res, url, token)
    const auth = () => {
      if (stopped) throw new ObjectError(503, 'storage-stopped')
      return ctx.workplace.directory.self(token)
    }
    const json = (data: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(data)) }
    if (url.pathname === '/objects' && req.method === 'GET') {
      json(objects.list(auth(), url.searchParams.get('after') ?? '', limits.pageSize))
      return
    }
    if (!match?.[1]) throw new ObjectError(404, 'object-not-found')
    auth()
    const id = match[1], action = match[2]
    if (!action && req.method === 'PUT') {
      const bytes = await uploadBody(req, limits.maxUploadBytes)
      json(await objects.upload(auth, id, bytes))
    } else if (!action && req.method === 'GET') {
      json(objects.metadata(auth(), id))
    } else if (!action && req.method === 'DELETE') {
      await objects.remove(auth, id)
      res.writeHead(204).end()
    } else if (action === 'link' && req.method === 'POST') {
      objects.metadata(auth(), id)
      const expiry = String(Date.now() + limits.linkTtlMs)
      json({ path: '/objects/' + id + '/content?until=' + expiry + '&sig=' + signature(token, id, expiry), expiresAt: Number(expiry) })
    } else if (action === 'content' && req.method === 'GET') {
      const expiry = url.searchParams.get('until') ?? '', sig = url.searchParams.get('sig') ?? ''
      if (!/^\d{1,16}$/u.test(expiry) || !/^[a-f0-9]{64}$/u.test(sig) ||
        !timingSafeEqual(Buffer.from(sig), Buffer.from(signature(token, id, expiry)))) throw new ObjectError(403, 'invalid-link')
      const bytes = await objects.download(() => {
        if (Date.now() >= Number(expiry)) throw new ObjectError(403, 'link-expired')
        return auth()
      }, id)
      res.setHeader('content-type', 'application/octet-stream')
      res.setHeader('content-disposition', 'attachment')
      res.end(bytes)
    } else throw new ObjectError(405, 'method-not-allowed')
  }
  const server = createServer({ requestTimeout: limits.timeoutMs }, (req, res) => {
    res.setHeader('cache-control', 'private, no-store')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('x-content-type-options', 'nosniff')
    const drained = finished(res, { cleanup: true }).catch(() => { /* A closed connection releases its transfer slot. */ })
    const work = handle(req, res).catch((error: unknown) => {
      const status = error instanceof ObjectError || error instanceof AccessError ? error.status : 503
      if (!(error instanceof ObjectError || error instanceof AccessError) && !res.destroyed) {
        ctx.logger.warn('Object storage operation failed; check the private bucket and SQLite journal before retrying: %s', error)
      }
      if (!res.destroyed) {
        res.writeHead(status, { 'content-type': 'application/json', connection: 'close' })
        res.end(JSON.stringify({ error: error instanceof ObjectError ? error.code : error instanceof AccessError ? 'access-refused' : 'storage-unavailable' }))
      }
    })
    const transfer = Promise.all([work, drained]).then(() => {})
    pending.add(transfer)
    void transfer.finally(() => pending.delete(transfer))
  })
  server.setTimeout(limits.timeoutMs, socket => socket.destroy())
  server.listen(limits.port, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing workplace object address')
  origin = 'http://127.0.0.1:' + String(address.port)
  return { origin, async close() {
    stopped = true
    const closed = new Promise<void>((resolve, reject) => server.close((error) => { if (error) reject(error); else resolve() }))
    server.closeAllConnections()
    await closed
    await Promise.allSettled(pending)
  } }
}
