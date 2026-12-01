/** Authenticated management of drafts, public pointers and project downloads. */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { WorkplaceRoutes } from '../http.ts'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { ObjectError } from '../objects.ts'
import { releaseChange, type Releases } from './releases.ts'
import { miniContent, miniProject } from './mini.ts'
import { publicationPage } from './page.ts'
import type { SiteHost } from './host.ts'


import { jsonBody } from '../json-body.ts'
/** Load the trusted management UI and bind operations to the authenticated owner.
 * @param ctx Workplace login service.
 * @param sites Durable release metadata.
 * @param host Dedicated visitor listener.
 * @returns Management route handler.
 */
export async function publicationRoutes(ctx: Context, sites: Releases, host: SiteHost): Promise<WorkplaceRoutes> {
  const root = dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-storage-workplace/package.json'))
  const script = await readFile(join(root, 'assets/publication.mjs'))
  return async (req, res, url, token) => {
    const path = url.pathname.slice('/publication'.length)
    const directory = ctx.workplace.directory
    const auth = () => directory.self(token)
    const json = (v: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(v))
    }
    if (req.method === 'GET' && path === '') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader(
        'content-security-policy',
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      )
      res.end(
        publicationPage((url.searchParams.get('lang') ?? req.headers['accept-language'] ?? 'zh').startsWith('en')),
      )
      return
    }
    if (req.method === 'GET' && path === '/client.mjs') {
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.end(script)
      return
    }
    try {
      if (req.method === 'POST' && path === '/login') {
        const d = z
          .object({ user: z.string().min(1).max(64), key: z.string().min(1).max(4096) })
          .strict()
          .parse(await jsonBody(req))
        json({ token: await directory.login(d.user, d.key) })
        return
      }
      auth()
      if (req.method === 'GET' && path === '/index') {
        json({
          mode: host.mode, miniVersions: sites.miniVersions(auth),
          sites: sites
            .list(auth, host.mode === 'preview-only' ? null : host.origin)
            .map(site => ({ ...site, url: site.active ? host.origin + '/sites/' + site.id : null })),
        })
        return
      }
      if (req.method === 'POST') {
        if (path === '/logout') {
          directory.logout(token)
          json({})
          return
        }
        const input = await jsonBody(req)
        if (path === '/change') {
          const op = releaseChange.parse(input)
          await sites.change(auth, op, op.action === 'publish' ? await host.verify() : null)
          json({})
          return
        }
        if (path === '/preview') {
          const d = z.object({ site: z.uuidv4(), object: z.uuidv4() }).strict().parse(input)
          json({ url: await host.preview(auth, d.site, d.object) })
          return
        }
        if (path === '/mini-version') {
          const { base,content } = z.strictObject({ base:z.int().nonnegative(),content:miniContent }).parse(input)
          await sites.saveMini(auth, base, content)
          json({ versions:sites.miniVersions(auth) })
          return
        }
        if (path === '/mini-export') {
          const { version } = z.strictObject({ version:z.int().positive() }).parse(input)
          const bytes = sites.exportMini(auth, version)
          res.setHeader('content-type', 'application/zip')
          res.setHeader('content-disposition', 'attachment; filename="mini-program.zip"')
          res.end(bytes)
          return
        }
        if (path === '/mini-project') {
          const content = miniContent.parse(input)
          auth()
          res.setHeader('content-type', 'application/zip')
          res.setHeader('content-disposition', 'attachment; filename="mini-program.zip"')
          res.end(miniProject(content))
          return
        }
      }
    } catch (error) {
      if (error instanceof z.ZodError) throw new ObjectError(400, 'invalid-fields')
      throw error
    }
    throw new ObjectError(404, 'not-found')
  }
}
