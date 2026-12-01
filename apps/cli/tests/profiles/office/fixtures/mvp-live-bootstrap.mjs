/** Readiness and model selection for the manual S13 browser acceptance runner. */
import { rename, writeFile } from 'node:fs/promises'

export const name = 'office-mvp-live-bootstrap'
export const inject = ['appReady', 'appExit', 'webServer', 'connection', 'agentDefaultModel', 'settings', 'workspaceRegistry']

/** Publish a private login URL after the real profile has activated. */
export function apply(ctx, config) {
  const exit = ctx.appExit
  ctx.effect(() => ctx.appReady.onReady(() => {
    void (async () => {
      await ctx.agentDefaultModel.saveSelection({ provider: 'minimax-cn', model: 'MiniMax-M3' })
      await ctx.settings.mutate('ui-settings-general', [{ op: 'set', path: ['welcomeNoticeVersion'], value: '2026-09-28.1' }])
      await ctx.workspaceRegistry.initializeDefault(async () => config.workspace)
      await writeFile(config.ready + '.tmp', JSON.stringify({ pid: process.pid, url: ctx.connection.authenticatedUrl(ctx.webServer.getOrigin()) }), { mode: 0o600 })
      await rename(config.ready + '.tmp', config.ready)
    })().catch(error => { console.error(error); exit(1) })
  }))
}
