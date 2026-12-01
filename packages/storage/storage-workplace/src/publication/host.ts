/** Dedicated credential-free visitor origin for generated pages and short-lived previews. */
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { z } from 'zod'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { ObjectError } from '../objects.ts'
import type { Releases } from './releases.ts'

/** Operators select preview-only, local hosting, or a dedicated HTTPS visitor domain. */
export const hostingSettings = z
  .object({
    port: z.int().min(0).max(65535),
    target: z.union([
      z.literal('preview-only'),
      z.literal('loopback'),
      z.string().refine((value) => {
        if (!URL.canParse(value)) return false
        const u = new URL(value)
        return (
          u.protocol === 'https:' &&
          u.origin === value &&
          (u.hostname === 'localhost' || /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/iu.test(u.hostname)) &&
          !u.hostname.endsWith('.localhost')
        )
      }),
    ]),
    maxVersions: z.int().positive(),
    maxPreviews: z.int().positive(),
  })
  .strict()

type Auth = Parameters<Releases['preview']>[0]
/** Isolated visitor listener, preview grants and hosting reachability check. */
export interface SiteHost {
  origin: string
  /** Selected hosting mode, also used for explicit publication confirmation. */
  mode: 'preview-only' | 'loopback' | 'https'
  /** Verify that the advertised URL reaches this listener before a public change.
   * @returns Origin serving this instance.
   */
  verify(): Promise<string>
  /** Create an expiring URL for one owner-selected version.
   * @param auth Live owner authorization.
   * @param site Owner's site.
   * @param object Immutable object ID.
   * @returns Short-lived preview URL.
   */
  preview(auth: Auth, site: string, object: string): Promise<string>
  /** Stop admission and drain outstanding reads. */
  close(): Promise<void>
}
/** Start only the generated-content listener; its routes never accept management credentials.
 * @param settings Operator-selected hosting mode and capacities.
 * @param releases Current release pointers.
 * @param limits Existing storage bounds and request deadlines.
 * @returns Visitor origin, preview issuance and lifecycle.
 */
export async function openHost(
  settings: z.infer<typeof hostingSettings>,
  releases: Releases,
  limits: { linkTtlMs: number; timeoutMs: number; maxConcurrent: number },
): Promise<SiteHost> {
  const grants = new Map<string, { auth: Auth; site: string; object: string; until: number }>()
  const pending = new Set<Promise<void>>()
  const instance = randomUUID()
  let origin = '',
    closed = false
  const mode = settings.target === 'preview-only' || settings.target === 'loopback' ? settings.target : 'https'
  async function serve(req: IncomingMessage, res: ServerResponse) {
    if (closed || pending.size >= limits.maxConcurrent) throw new ObjectError(503, 'busy')
    if (req.headers.host !== new URL(origin).host || !['GET', 'HEAD'].includes(req.method ?? ''))
      throw new ObjectError(404, 'not-found')
    const path = req.url ?? ''
    if (path === '/.well-known/dsh-publication' && req.method === 'HEAD') {
      res.setHeader('x-dsh-instance', instance)
      res.writeHead(204).end()
      return
    }
    const match = /^\/(sites|preview)\/([0-9a-f-]{36})$/u.exec(path)
    if (!match?.[2]) throw new ObjectError(404, 'not-found')
    let bytes: Buffer
    if (match[1] === 'preview') {
      const grant = grants.get(match[2])
      if (!grant) throw new ObjectError(404, 'not-found')
      bytes = await releases.preview(
        () => {
          if (closed || Date.now() >= grant.until) throw new ObjectError(404, 'not-found')
          return grant.auth()
        },
        grant.site,
        grant.object,
      )
    } else {
      if (mode === 'preview-only') throw new ObjectError(404, 'not-found')
      bytes = await releases.publicBytes(match[2], origin)
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(req.method === 'HEAD' ? undefined : bytes)
  }
  const server = createServer({ requestTimeout: limits.timeoutMs }, (req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader(
      'content-security-policy',
      [
        'sandbox allow-scripts',
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        'img-src data:',
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
    )
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('cross-origin-opener-policy', 'same-origin')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
    const work = serve(req, res).catch((error: unknown) => {
      res.writeHead(error instanceof ObjectError ? error.status : error instanceof AccessError ? 404 : 503).end()
    })
    pending.add(work)
    void work.finally(() => pending.delete(work))
  })
  server.setTimeout(limits.timeoutMs, socket => socket.destroy())
  server.listen(settings.port, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing publication listener address')
  origin = mode === 'https' ? settings.target : 'http://localhost:' + String(address.port)
  async function checkIngress() {
    const response = await fetch(origin + '/.well-known/dsh-publication', {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(limits.timeoutMs),
    }).catch(() => {
      throw new ObjectError(503, 'hosting-unavailable')
    })
    if (response.status !== 204 || response.headers.get('x-dsh-instance') !== instance)
      throw new ObjectError(503, 'hosting-unavailable')
  }
  return {
    origin,
    mode,
    async verify() {
      if (mode === 'preview-only') throw new ObjectError(503, 'hosting-unavailable')
      await checkIngress()
      return origin
    },
    async preview(auth, site, object) {
      await checkIngress()
      await releases.preview(auth, site, object)
      auth()
      const now = Date.now()
      for (const [key, value] of grants) if (value.until <= now) grants.delete(key)
      if (grants.size >= settings.maxPreviews) throw new ObjectError(429, 'too-many-previews')
      const key = randomUUID()
      grants.set(key, { auth, site, object, until: now + limits.linkTtlMs })
      return origin + '/preview/' + key
    },
    async close() {
      closed = true
      grants.clear()
      const done = new Promise<void>((resolve, reject) => server.close((err) => {
        if (err) reject(err)
        else resolve()
      }))
      server.closeAllConnections()
      await done
      await Promise.allSettled(pending)
    },
  }
}
