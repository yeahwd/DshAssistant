/** Mount the release store, isolated website host and private management routes together. */
import type { Context } from '@deepseek-ai/cordis'
import type { z } from 'zod'
import type { settingsSchema } from '../bucket.ts'
import type { Objects } from '../objects.ts'
import { openHost, type hostingSettings, type SiteHost } from './host.ts'
import { Releases, publicationDomain } from './releases.ts'
import type { WorkplaceRoutes } from '../http.ts'
import { publicationRoutes } from './routes.ts'

/** Activate publication after the private bucket and organization directory have opened.
 * @param ctx Host of the object service.
 * @param objects Owner-scoped private artifacts.
 * @param config Dedicated visitor host settings.
 * @param limits Existing object request limits.
 * @returns Private management handler and disposer.
 */
export async function openPublication(
  ctx: Context,
  objects: Objects,
  config: z.infer<typeof hostingSettings>,
  limits: z.infer<typeof settingsSchema>,
): Promise<{ handle: WorkplaceRoutes; purge(org: string, id: string): Promise<void>; close(): Promise<void> }> {
  const db = await ctx.storageDomain.open(publicationDomain)
  const releases = new Releases(db, objects, ctx.workplace.directory, config.maxVersions)
  let host: SiteHost | undefined
  const close = async () => {
    try {
      await host?.close()
    } finally {
      await db.close()
    }
  }
  try {
    host = await openHost(config, releases, limits)
    return { handle: await publicationRoutes(ctx, releases, host), purge: (org, id) => releases.purge(org, id), close }
  } catch (error) {
    await close()
    throw error
  }
}
