/** Private organization object storage for a dedicated server profile. */
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { openBucket, settingsSchema } from './bucket.ts'
import { objectDomain, Objects } from './objects.ts'
import { TeamLibrary, teamDomain } from './collaboration/library.ts'
import { teamRoutes } from './collaboration/routes.ts'
import { teamTools } from './collaboration/tools.ts'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { openPublication } from './publication/index.ts'
import { openCatalog } from './catalog/routes.ts'
import { purgeObjectReferences } from './retention.ts'
import { listen } from './http.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Loopback origin for authenticated workplace storage clients. */
    workplaceObjectOrigin: string
  }
}

/** Identity and the routed durable storage domain must exist before admission. */
export const inject = ['workplace', 'storageDomain']

/** The private settings file owns connection credentials and operational limits. */
export interface Config {
  /** Absolute path to operator-owned JSON settings. */
  settingsFile: string
}

/** Public configuration contains only the settings file reference. */
export const Config: z<Config> = z.object({ settingsFile: z.string().required() })

/** Recover durable work, open the listener and close it before releasing SQLite.
 * @param ctx Profile host.
 * @param config Reference to the private settings file.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!isAbsolute(config.settingsFile)) throw new Error('Workplace object settings require an absolute file path')
  const contents = await readFile(config.settingsFile, 'utf8')
  let parsed: unknown
  try { parsed = JSON.parse(contents) } catch (_error) { throw new Error('Invalid JSON in private workplace object settings') }
  const settings = settingsSchema.safeParse(parsed)
  if (!settings.success) throw new Error('Invalid workplace object settings; check the connection and limit fields')
  const bucket = openBucket(settings.data)
  const db = await ctx.storageDomain.open(objectDomain)
  let shared: Domain<typeof teamDomain> | undefined
  let publication: Awaited<ReturnType<typeof openPublication>> | undefined
  let catalog: Awaited<ReturnType<typeof openCatalog>> | undefined
  let library: TeamLibrary | undefined
  let api: Awaited<ReturnType<typeof listen>>
  async function closeStorage() {
    try {
      await catalog?.close()
    } finally {
      try {
        await publication?.close()
      } finally {
        try { await shared?.close() } finally { await db.close() }
      }
    }
  }
  let timer: NodeJS.Timeout | undefined
  let maintenance: Promise<void> = Promise.resolve()
  let stopping = false
  try {
    const objects = new Objects(db,bucket,(actor,origin,id)=>{
      const directory=ctx.workplace.directory, asset=directory.custody(actor.org,'document',origin,id)
      return asset
        ? actor.user === asset.custodian && directory.enrolledMember(actor.org, actor.user).generation === asset.generation
        : actor.user === origin
    })
    await bucket.check()
    const retention = ctx.workplace.directory.governed ? {
      days: (org: string) => ctx.workplace.directory.rules(org).retentionDays,
      purge: (org: string, id: string) => purgeObjectReferences(ctx, org, id, {
        team: library?.purge.bind(library), sites: publication?.purge.bind(publication), catalog: catalog?.purge.bind(catalog),
      }),
    } : undefined
    await objects.recover(settings.data.bucket, retention)
    const limits = settings.data.collaboration
    let routes: Awaited<ReturnType<typeof teamRoutes>> | undefined
    if (limits) {
      shared = await ctx.storageDomain.open(teamDomain)
      const team = new TeamLibrary(shared, objects, ctx.workplace.directory, limits.maxTextBytes, limits.maxLines)
      library = team
      routes = await teamRoutes(ctx, team, limits.maxTextBytes, limits.pollMs, !!settings.data.publication)
      ctx.inject(['tools'], (consumer) => { teamTools(consumer, team) })
    }
    if (settings.data.publication) publication = await openPublication(ctx, objects, settings.data.publication, settings.data)
    if (settings.data.catalog) catalog = await openCatalog(ctx, objects, settings.data.catalog)
    api = await listen(ctx, objects, settings.data, routes, publication?.handle, catalog?.handle)
    if (retention) {
      const schedule = () => {
        if (stopping) return
        timer = setTimeout(() => {
          maintenance = objects.expire(retention).catch(() => {
            ctx.logger.warn('Workplace retention deferred. Check private storage and its object journal.')
          }).then(schedule)
        }, settings.data.retentionSweepMs).unref()
      }
      schedule()
    }
  } catch (error) {
    await closeStorage()
    throw error
  }
  ctx.effect(() => async () => {
    stopping = true
    clearTimeout(timer)
    try {
      await api.close()
      await maintenance
      await library?.drain()
    } finally { await closeStorage() }
  }, 'workplace object listener and database')
  const team = library
  if (team && ctx.workplace.directory.governed) await ctx.inject(['workplaceConsolePages'], nested =>
    nested.effect(()=>nested.workplaceConsolePages.registerEvidence('library', org=>team.companyRecords(org))))
  if (team && ctx.workplace.directory.governed) ctx.provide('workplaceGroupLibrary', {
    migrationDigest: org=>team.migrationDigest(org),
    skills: org => catalog?.skills(org) ?? [],
    list: actor => team.list(actor).items.map(({ id, name, owner, role }) => ({ id, name, owner, role })),
    read: (actor, owner, id, selected) => {
      const document = team.read(actor, owner, id)
      const revision = selected ?? document.versions.length - 1
      const version = document.versions[revision]
      if (!version) throw new Error('Approved document revision is unavailable')
      return { name: document.name, revision, text: version.text }
    },
  })
  ctx.provide('workplaceObjectOrigin', api.origin)
}
