/** Read-only market index and npm registry beside authenticated catalog moderation. */
import type { Context } from '@deepseek-ai/cordis'
import semver from 'semver'
import { z } from 'zod'
import { jsonBody } from '../json-body.ts'
import type { WorkplaceRoutes } from '../http.ts'
import { ObjectError, type Objects } from '../objects.ts'
import type { catalogSettings } from './archive.ts'
import { Catalog, catalogDomain, decision, submission } from './releases.ts'

const categories = {
  expert: { title: { en: 'Experts', zh: '专家' } },
  skill: { title: { en: 'Skills', zh: '技能' } },
  template: { title: { en: 'Templates', zh: '模板' } },
  connector: { title: { en: 'Connectors', zh: '连接器' } },
}
const registryPath = '/catalog/registry/'
const archivePath = '/catalog/archives/'

function routes(catalog: Catalog): WorkplaceRoutes {
  return async (req, res, url, token) => {
    const json = (value: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(value))
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.pathname === '/catalog/reviews') {
        json(catalog.reviews(token))
        return
      }
      if (url.pathname === '/catalog/review-archive' || url.pathname.startsWith(archivePath)) {
        const privateRead = url.pathname === '/catalog/review-archive'
        const parts = privateRead
          ? [url.searchParams.get('name'), url.searchParams.get('version')]
          : url.pathname
            .slice(archivePath.length)
            .match(/^([^/]+)\/([^/]+)\.tgz$/u)
            ?.slice(1)
        if (!parts?.[0] || !parts[1]) throw new ObjectError(404, 'catalog-version-unavailable')
        const bytes = await catalog.bytes(
          privateRead ? parts[0] : decode(parts[0]),
          parts[1],
          privateRead ? token : undefined,
        )
        res.setHeader('content-type', 'application/octet-stream')
        res.setHeader('content-length', bytes.length)
        res.setHeader('content-disposition', 'attachment')
        res.end(req.method === 'HEAD' ? undefined : bytes)
        return
      }
      const registry = url.origin + registryPath
      const releasesByVersion = catalog
        .published()
        .sort((a, b) => semver.rcompare(a.manifest.version, b.manifest.version))
      const packages = Map.groupBy(releasesByVersion, row => row.manifest.name)
      if (url.pathname === '/catalog/index.json') {
        const plugins = Array.from(packages, ([name, releases]) => {
          const first = releases[0]
          if (!first) throw new Error('Empty catalog package group')
          return {
            name,
            title: first.title,
            author: first.owner,
            metadata: { category: first.category },
            versions: releases.map(row => ({
              version: row.manifest.version,
              publishTimestamp: row.publishedAt,
              engines: row.manifest.engines,
              source: { type: 'npm', registry },
            })),
          }
        })
        json({
          format: 1,
          title: { en: 'Workplace extensions', zh: '工作区扩展' },
          metadata: { categories },
          plugins,
        })
        return
      }
      if (url.pathname.startsWith(registryPath)) {
        const name = decode(url.pathname.slice(registryPath.length)),
          releases = packages.get(name)
        if (!releases?.[0]) throw new ObjectError(404, 'catalog-package-unavailable')
        json({
          name,
          'dist-tags': { latest: releases[0].manifest.version },
          versions: Object.fromEntries(
            releases.map((row) => {
              const version = row.manifest.version
              return [
                version,
                {
                  ...row.manifest,
                  dist: {
                    integrity: row.integrity,
                    tarball: url.origin + archivePath + encodeURIComponent(name) + '/' + version + '.tgz',
                  },
                },
              ]
            }),
          ),
          time: Object.fromEntries(
            releases.map(row => [row.manifest.version, new Date(row.publishedAt * 1000).toISOString()]),
          ),
        })
        return
      }
    }
    if (req.method === 'POST' && (url.pathname === '/catalog/submit' || url.pathname === '/catalog/decide')) {
      catalog.reviews(token)
      try {
        const body = await jsonBody(req)
        if (url.pathname === '/catalog/submit') await catalog.submit(token, submission.parse(body))
        else await catalog.change(token, decision.parse(body))
      } catch (error) {
        if (error instanceof z.ZodError) throw new ObjectError(400, 'invalid-fields')
        throw error
      }
      json({})
      return
    }
    throw new ObjectError(404, 'not-found')
  }
}
function decode(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch (_error) {
    throw new ObjectError(400, 'invalid-package-path')
  }
}
/** Mount a catalog on the workplace listener and keep its database open until requests drain.
 * @param ctx Workplace server context.
 * @param objects Verified, private package archives.
 * @param settings Operator-selected organization, namespace and limits.
 * @returns HTTP handler and storage disposer.
 */
export async function openCatalog(
  ctx: Context,
  objects: Objects,
  settings: z.infer<typeof catalogSettings>,
): Promise<{
  skills(org:string):string[]
  handle:WorkplaceRoutes
  purge(org:string,id:string):Promise<void>
  close():Promise<void>
}> {
  const db = await ctx.storageDomain.open(catalogDomain)
  const service = new Catalog(db, objects, ctx.workplace.directory, settings)
  return { skills: org => service.published().filter(row => row.org === org && row.category === 'skill').map(row => row.manifest.name + '@' + row.manifest.version), handle: routes(service), purge: (org, id) => service.purge(org, id), close: () => db.close() }
}
