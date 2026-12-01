/** Same-origin team library HTML, authenticated queries and reviewed document writes. */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { ObjectError } from '../objects.ts'
import { TeamLibrary, operation, permission } from './library.ts'
import { page } from './page.ts'

const file = z.object({ id: z.uuidv4(), name: z.string().trim().min(1).max(200) }).strict()
const login = z.object({ user: z.string().max(64), key: z.string().min(1).max(4096) }).strict()
async function body(req: IncomingMessage, max: number) {
  if (req.headers['content-type'] !== 'application/json') throw new ObjectError(415, 'expected-json')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk) || (size += chunk.length) > max) throw new ObjectError(413, 'document-limit')
    chunks.push(chunk)
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString())
    return v
  } catch (_error) {
    throw new ObjectError(400, 'invalid-json')
  }
}
/** Create the handler for the optional library routes on the existing object origin.
 * @param ctx Host with workplace authentication.
 * @param library Authoritative review and permission service.
 * @param maxTextBytes Per-document text limit.
 * @param pollMs Active-editor refresh interval.
 * @param publication Whether to link to the release manager.
 * @returns Handler for requests under /library.
 */
export async function teamRoutes(
  ctx: Context,
  library: TeamLibrary,
  maxTextBytes: number,
  pollMs: number,
  publication = false,
): Promise<(req: IncomingMessage, res: ServerResponse, url: URL, token: string) => Promise<void>> {
  const assets = dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-storage-workplace/package.json'))
  const script = await readFile(join(assets, 'assets/library.mjs'))
  return async (req, res, url, token) => {
    const route = url.pathname.slice('/library'.length)
    const directory = ctx.workplace.directory
    const auth = () => directory.self(token)
    const json = (data: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(data))
    }
    if (req.method === 'GET' && (route === '' || route === '/')) {
      res.setHeader(
        'content-security-policy',
        "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      )
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(
        page(
          (url.searchParams.get('lang') ?? req.headers['accept-language'] ?? 'zh').startsWith('en') ? 'en' : 'zh',
          pollMs,
          publication,
        ),
      )
      return
    }
    if (req.method === 'GET' && route === '/client.mjs') {
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.end(script)
      return
    }
    try {
      if (req.method === 'POST' && route === '/login') {
        const v = login.parse(await body(req, 8192))
        json({ token: await directory.login(v.user, v.key) })
        return
      }
      const a = auth()
      if (req.method === 'GET') {
        if (route === '/index') {
          json({ ...library.list(a), user: a.user })
          return
        }
        if (route === '/document') {
          json(library.read(a, url.searchParams.get('owner') ?? '', url.searchParams.get('id') ?? ''))
          return
        }
      }
      if (req.method === 'POST') {
        if (route === '/logout') {
          directory.logout(token)
          json({})
          return
        }
        const v = await body(req, Math.max(8192, 6 * maxTextBytes + 4096))
        if (route === '/share') {
          const d = file.parse(v)
          await library.share(auth, d.id, d.name)
        } else if (route === '/permission') await library.setPermission(auth, permission.parse(v))
        else if (route === '/accept')
          await library.acceptInvite(auth, z.object({ invite: z.uuidv4() }).strict().parse(v).invite)
        else if (route === '/edit') await library.edit(auth, operation.parse(v))
        else throw new ObjectError(404, 'not-found')
        json({})
        return
      }
    } catch (error) {
      if (error instanceof z.ZodError) throw new ObjectError(400, 'invalid-fields')
      throw error
    }
    throw new ObjectError(404, 'not-found')
  }
}
