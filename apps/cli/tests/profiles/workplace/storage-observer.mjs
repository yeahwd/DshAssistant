/** Expose ephemeral ports and lifecycle controls over the test child's private IPC channel. */
import { pathToFileURL } from 'node:url'
export const inject = ['appReady', 'appExit', ...(process.env.DSH_TEST_COLLAB ? ['llm','agents','workplace','tools'] : []), ...(process.env.DSH_WORKPLACE_SYNC_PORT === undefined ? [] : ['schedule', 'sessionPersistence'])]
export async function apply(ctx) {
  const drive = process.env.DSH_TEST_COLLAB ? (await import('./collaboration-agent.mjs')).createAgentDriver(ctx) : undefined
  ctx.effect(() =>
    ctx.appReady.onReady(() => {
      async function control(input) {
        let {action,id}=input
        if(action==='team-agent' && drive) {
          try {process.send(await drive(input))}catch(error){process.send({error:String(error)})}
          return
        }
        if (action === 'local-plan') {
          try {
            if (!id) {
              const { SESSION_FORMAT_VERSION } = await import('@deepseek-ai/dsh-session')
              const sessionId = 'sync-local-target'
              const handle = await ctx.sessionPersistence.create({ id: sessionId, version: SESSION_FORMAT_VERSION, createdAt: Date.now(), isSeeded: false })
              try { await handle.flush() } finally { await handle.close() }
              const item = await ctx.schedule.create({title: 'Private reminder', prompt: 'Local input', timing:{kind:'after', after_seconds:3600}, target:{kind:'session',sessionId}})
              id = item.id
            }
            const list = await ctx.schedule.list()
            process.send({ id, titles:list.items.map(item=>item.title) })
          } catch (error) { process.send({error:String(error)}) }
        } else if (action === 'check-worker-entry' || action === 'check-object-entry') {
          const worker = action === 'check-worker-entry'
          const module = await import(pathToFileURL(worker ? process.env.DSH_TEST_WORKER_ENTRY : process.env.DSH_TEST_PUBLICATION_ENTRY).href)
          const entry = [...ctx.get('loader').entries()].find((row) => row.options.id === (worker ? 'workplace-jobs' : 'workplace-objects'))
          process.send({ matched: entry?.moduleNamespace?.apply === module.apply,
            entry: entry?.options.name,
            profileMode: process.env.DSH_EXAMPLE_MODE ?? 'default' })
        } else if (action === 'unload') {
          const entry = [...ctx.get('loader').entries()].find((row) => row.options?.id === id)
          await entry.fiber.dispose()
          process.send({
            removed: ctx.get(id === 'workplace-jobs' ? 'workplaceJobOrigin' : 'workplaceObjectOrigin') === undefined,
          })
        } else if (action === 'stop') {
          process.off('message', control)
          process.disconnect()
          ctx.appExit(0)
        }
      }
      process.on('message', control)
      process.send({
        sync: ctx.get('workplaceSyncOrigin') ?? null,
        jobs: ctx.get('workplaceJobOrigin') ?? null,
        origin: ctx.get('workplaceObjectOrigin') ?? null,
        identity: ctx.get('workplace')?.origin ?? null,
      })
      return () => process.off('message', control)
    }),
  )
}
