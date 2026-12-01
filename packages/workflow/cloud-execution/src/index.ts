/** Durable cloud execution for the dedicated workplace server profile. */
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-storage-workplace'
import z from '@deepseek-ai/schemastery'
import { settingsSchema, type WorkplaceWorkerSettings, type ExecutionProvider } from './provider.ts'
import { DockerProvider } from './docker.ts'
import { Jobs, jobDomain } from './jobs.ts'
import { mountSync } from './sync/plugin.ts'
import { openChannel } from './channel/routes.ts'
import { NativePush } from './mobile/push.ts'
import { pushProviders } from './mobile/push-providers.ts'
import { listen } from './http.ts'

export type { ExecutionProvider, WorkplaceDispatch, WorkplaceWorkerObservation, WorkplaceLeaseId } from './provider.ts'
declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Loopback sync origin while device synchronization is enabled. */
    workplaceSyncOrigin: string
    /** Authenticated loopback job API. */
    workplaceJobOrigin: string
    /** Operator-installed execution adapter selected by private worker settings. */
    workplaceExecutionProvider: ExecutionProvider
  }
}
/** Required services for authenticated admission, journaling and artifact publication. */
export const inject = ['workplace', 'storageDomain', 'workplaceObjectOrigin']
/** Operator-owned configuration file reference. */
export interface Config {
  /** Enable the sync client on this loopback port, or use zero for an assigned port. */
  syncPort?: number
  /** Optional private bot configuration enabling the Feishu assistant. */
  channelFile?: string
  /** Absolute path to operator-owned JSON settings. */
  settingsFile: string
}
/** Private settings must use an absolute path. */
export const Config: z<Config> = z.object({
  syncPort: z.number().step(1).min(0).max(65535),
  settingsFile: z.string().required(),
  channelFile: z.string(),
})

/** Open admission and reconcile existing leases while this profile is active.
 * @param ctx Single-writer server host.
 * @param config Location of execution settings.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!isAbsolute(config.settingsFile)) throw new Error('Worker settings require an absolute path')
  const settings = settingsSchema.parse(JSON.parse(await readFile(config.settingsFile, 'utf8')))
  if (settings.provider === 'docker') {
    const docker = new DockerProvider(settings)
    await docker.checkImage()
    await serve(ctx, settings, docker, config)
  } else {
    if (!ctx.get('workplaceExecutionProvider')) throw new Error('Selected worker execution adapter is unavailable')
    await ctx.inject(['workplaceExecutionProvider'], nested =>
      serve(nested, settings, nested.workplaceExecutionProvider, config),
    )
  }
}

async function serve(ctx: Context, settings: WorkplaceWorkerSettings, provider: ExecutionProvider, config: Config) {
  const db = await ctx.storageDomain.open(jobDomain),
    jobs = new Jobs(db, provider, settings, ctx.workplace.directory,ctx.workplace.departmentOf)
  let channel: Awaited<ReturnType<typeof openChannel>> | undefined
  let push: NativePush | undefined
  let api: Awaited<ReturnType<typeof listen>>
  try {
    await jobs.bind()
    if (config.channelFile !== undefined) channel = await openChannel(ctx, config.channelFile, jobs, settings)
    if (settings.nativePush) {
      const senders = await pushProviders(settings.nativePush)
      push = new NativePush(ctx.workplace.directory, jobs, senders, settings.nativePush.retryMs, (platform, state) => {
        ctx.logger.warn('Native push %s: %s. Check provider credentials and task history.', platform, state)
      })
    }
    api = await listen(ctx, jobs, settings, channel?.handle, push)
  } catch (error) {
    push?.close()
    try { await channel?.close() } finally { await db.close() }
    throw error
  }
  const stop = new AbortController()
  function poll(run: () => Promise<void>) {
    let timer: NodeJS.Timeout | undefined
    let active = Promise.resolve()
    const next = () => {
      active = run().catch(failed).then(() => {
        if (!stop.signal.aborted) timer = setTimeout(next, settings.pollMs)
      })
    }
    next()
    return () => { clearTimeout(timer); return active }
  }
  function failed(error: unknown) {
    ctx.logger.warn('Worker reconciliation deferred: %s', error instanceof Error ? error.message : 'unavailable')
  }
  const drainJobs = poll(() => jobs.tick(failed))
  const drainPush = push && poll(push.tick.bind(push))
  const drainChannel = channel && poll(channel.tick)
  ctx.effect(
    () => async () => {
      stop.abort()
      push?.close()
      channel?.abort()
      try {
        await api.close()
        await Promise.all([drainJobs(), drainChannel?.(), drainPush?.()])
      } finally {
        try { await channel?.close() } finally { await db.close() }
      }
    },
    'worker admission, lease reconciliation and database',
  )
  if (ctx.workplace.directory.governed) await ctx.inject(['workplaceConsolePages'], nested=>
    nested.effect(()=>nested.workplaceConsolePages.registerEvidence('jobs',(org)=>{
      const entries=jobs.entries(org)
      return { records:entries.length,events:entries.flatMap(row=>row.at?[{ id:row.id,action:row.state,at:row.at }]:[]) }
    })))
  if (ctx.workplace.directory.governed) ctx.provide('workplaceGroupUsage', { usage: org => jobs.companyUsage(org),entries:org=>jobs.entries(org) })
  ctx.provide('workplaceJobOrigin', api.origin)
  ctx.logger.info('Workplace jobs: %s', api.origin)
  const { syncPort } = config
  if (syncPort !== undefined) await ctx.inject(['schedule'], nested => mountSync(nested, jobs, syncPort, settings))
}
