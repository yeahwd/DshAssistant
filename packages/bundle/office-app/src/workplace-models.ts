/** Employee-side model discovery. The workplace controls every upstream endpoint and credential. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { managedPiAiAdapter, resolveProfiles, type ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'

const catalog = z.object({ data: z.array(z.object({
  id: z.string().min(1), name: z.string().min(1), contextWindow: z.int().positive(), maxTokens: z.int().positive(),
})) })

export const name = 'office-models'
export const inject = ['llm', 'agentDefaultModel']
/** Catalog refresh timing for a signed-in Office Host. */
export interface Config { refreshMs: number }

/** Connect the employee Host to the configured workplace model service.
 * @param ctx Private Host context.
 * @param config Catalog refresh interval. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const origin = process.env.DSH_OFFICE_MODEL_ORIGIN, token = process.env.DSH_OFFICE_MODEL_TOKEN
  if (!token) return
  if (!origin) throw new Error('Missing workplace model origin')
  await registerWorkplaceModels(ctx, origin, token, config.refreshMs)
}

/** Register the private model route and refresh its advertised catalog for this login.
 * @param ctx Employee Host lifetime.
 * @param origin Verified workplace origin.
 * @param token Inference-only bearer.
 * @param refreshMs Directory refresh interval.
 */
export async function registerWorkplaceModels(ctx: Context, origin: string, token: string, refreshMs: number): Promise<void> {
  const stop = new AbortController()
  const baseURL = new URL('/v1', origin).href
  ctx.on('llm-pi-ai/request-headers',(request,_headers,next)=>{
    const headers=next()
    if (request.provider==='workplace' && request.baseURL===baseURL) headers.set('x-workplace-request',randomUUID())
    return headers
  })
  let profiles: ReadonlyMap<string, ResolvedPiAiProviderProfile> = new Map()
  const adapter = managedPiAiAdapter(ctx, () => profiles, () => Promise.resolve(token))
  let handle: ReturnType<typeof ctx.llm.registerAdapter> | undefined
  let last = '[]', pending: Promise<void> | undefined, disconnected = false
  const publish = (models: z.infer<typeof catalog>['data']) => {
    const signature = JSON.stringify(models)
    if (signature === last || stop.signal.aborted) return
    const enabled = profiles.size > 0
    profiles = models.length ? resolveProfiles({ workplace: { displayName: 'Workplace', api: 'openai-completions',
      baseURL, models, defaultInput: ['text'] } }) : new Map()
    last = signature
    if (!handle && profiles.size) handle = ctx.llm.registerAdapter(['workplace'], adapter)
    else if (enabled !== (profiles.size > 0)) handle?.replace(profiles.size ? ['workplace'] : [])
    else ctx.emit('llm/models-updated', 'workplace')
  }
  const refresh = async () => {
    try {
      const response = await fetch(baseURL + '/models', { redirect: 'error', headers: { authorization: 'Bearer ' + token },
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(refreshMs)]) })
      if (!response.ok) throw new Error('Workplace model directory unavailable')
      const models = catalog.parse(await response.json()).data
      publish(models)
      const first = models[0], selection = ctx.agentDefaultModel.currentSelection()
      if (!stop.signal.aborted && first && (selection.provider !== 'workplace' || !models.some(row => row.id === selection.model))) {
        await ctx.agentDefaultModel.saveSelection({ provider: 'workplace', model: first.id })
      }
      disconnected = false
    } catch {
      if (stop.signal.aborted) return
      publish([])
      if (!disconnected) ctx.logger.warn('Workplace model directory is unavailable')
      disconnected = true
    }
  }
  const reload = () => pending ??= refresh().finally(() => { pending = undefined })
  ctx.effect(() => {
    const timer = setInterval(() => { void reload() }, refreshMs)
    timer.unref()
    return async () => { clearInterval(timer); stop.abort(); await pending }
  }, 'private model catalog')
  await reload()
}
