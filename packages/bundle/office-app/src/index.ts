/** Human control over browser and desktop actions in the office profile. */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import * as workplaceModels from './workplace-models.ts'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-browser-use'
import type {} from '@deepseek-ai/dsh-computer-use'
import type {} from '@deepseek-ai/dsh-cua'

declare module '@deepseek-ai/cordis' { interface Context { officeDeviceControl: OfficeDeviceControl } }

const browserPrefix = 'mcp__playwright-mcp__'
const observations = new Set(['getCapabilities', 'findApps', 'getState', 'listWindows', 'screenshot'])
const browserActions = new Set(['browser_navigate', 'browser_navigate_back', 'browser_click', 'browser_press_key',
  'browser_type', 'browser_fill_form', 'browser_select_option', 'browser_tabs', 'browser_close', 'browser_snapshot', 'browser_take_screenshot'])

/** Company model catalog refresh timing for signed-in Office Desktop. */
export interface Config {
  /** Milliseconds between company model directory refreshes. */
  modelRefreshMs: number
}

/** Office hosts sharing the user's desktop hold a single writer lock until the owning task releases it. */
export default class OfficeDeviceControl extends Service {
  static inject = ['commands', 'tools', 'approval', 'agents']
  static Config: Schema<Config> = Schema.object({ modelRefreshMs: Schema.number().step(1).min(1000).max(2147483647).default(30000) })
  private pauseRevision = 0
  private paused = false
  private stopping = false
  private lifetime = new AbortController()
  private readonly active = new Set<Promise<unknown>>()
  private lease: { agent: Agent; ready: Promise<void>; release: () => void; closed: Promise<void> } | undefined
  private draining: Promise<void> | undefined
  private readonly owners = new Map<Agent, () => Promise<void>>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'officeDeviceControl')
    if (process.env.DSH_OFFICE_PRIVATE_DESKTOP === '1') ctx.plugin(workplaceModels, { refreshMs: config.modelRefreshMs })
    ctx.commands.register({
      name: 'device-control', description: 'Browser and desktop status, pause for takeover, or resume',
      input: { hint: 'status | permissions | pause | resume' },
      handler: async ({ rawInput }) => {
        const action = rawInput.trim() || 'status'
        if (action === 'permissions') {
          const access = ctx.get('cuaAccess')
          if (!access) return { kind: 'success', text: 'Desktop permissions: no active native provider.' }
          const permissions = await access.systemStatus()
          return { kind: 'success', text: [
            'Accessibility: ' + String(permissions.accessibility), 'Screen Recording: ' + String(permissions.screenRecording),
          ].join('\n') }
        }
        if (action === 'pause') await this.pause()
        else if (action === 'resume') {
          const revision = this.pauseRevision
          await this.draining
          if (revision !== this.pauseRevision) return { kind: 'error', text: 'Device control was paused again.' }
          if (this.stopping) return { kind: 'error', text: 'Office device control is closing.' }
          this.lifetime = this.paused ? new AbortController() : this.lifetime
          this.paused = false
        } else if (action !== 'status') return { kind: 'error', text: 'Use /device-control status, permissions, pause or resume.' }
        const state = this.draining ? 'stopping' : this.paused ? 'paused' : this.active.size ? 'running' : 'ready'
        return { kind: 'success', text: [
          'Control: ' + state, 'Browser: ' + (ctx.get('browserUse')?.providerName ?? 'off'),
          'Desktop: ' + (ctx.get('computerUse')?.providerName ?? 'off'),
          'Desktop task: ' + (this.lease?.agent.id ?? 'none'),
        ].join('\n') }
      },
    })
    ctx.on('tools/execute', async (exec, next) => {
      const desktop = exec.name === 'cua'
      if (!desktop && !exec.name.startsWith(browserPrefix)) return next()
      const agent = exec.agent
      if (!agent || ctx.agents.get(agent.id) !== agent || this.paused || this.stopping) throw new Error('Office device control is paused or unavailable')
      const args = exec.arguments as Record<string, unknown> | null
      const operation = desktop ? String(args?.method) : exec.name.slice(browserPrefix.length)
      if (!desktop && !browserActions.has(operation)) throw new Error('This browser operation is unavailable in the office profile')
      const original = exec.signal
      const signal = AbortSignal.any([original, this.lifetime.signal])
      const task = Promise.resolve().then(async () => {
        signal.throwIfAborted()
        if (desktop && !['getCapabilities', 'findApps'].includes(operation)) await this.acquire(agent)
        signal.throwIfAborted()
        const readOnly = desktop ? observations.has(operation) : operation === 'browser_snapshot' && args?.filename === undefined
        if (!readOnly) {
          const params = desktop ? args?.params as Record<string, unknown> | undefined : args
          let target = params?.element ?? params?.ref ?? params?.selector ?? params?.windowId ?? params?.appHandle
          if (operation === 'browser_navigate' && typeof params?.url === 'string') {
            const destination = new URL(params.url)
            target = destination.origin + destination.pathname
          }
          const key = typeof params?.key === 'string' ? params.key : undefined
          const triggersSubmit = key === 'Enter' || key === 'Return' || params?.submit === true
          if (key && operation === 'browser_press_key') target = key
          const reason = operation + (typeof target === 'string' || typeof target === 'number' ? ' · ' + String(target) : '')
          const decision = await ctx.approval.request({ agent, toolName: exec.name, callId: exec.callId, signal, reason,
            displayReason: {
              en: (triggersSubmit ? 'This can submit the focused form. Allow once? ' : 'Allow this action once? ') + reason,
              zh: (triggersSubmit ? '这可能会提交当前表单。允许执行一次吗？' : '允许执行这一次操作吗？') + reason,
            } })
          if (decision !== 'allowed-once') { this.stopAfterFailure(); throw new Error('Office device action was not approved') }
        }
        signal.throwIfAborted()
        exec.signal = signal
        try {
          const result = await next()
          if (result.isError) { this.stopAfterFailure(); return result }
          signal.throwIfAborted()
          return result
        } catch (error) {
          this.stopAfterFailure()
          throw error
        } finally { exec.signal = original }
      })
      const cancelled = () => { this.stopAfterFailure() }
      original.addEventListener('abort', cancelled, { once: true })
      this.active.add(task)
      try { return await task } finally { this.active.delete(task); original.removeEventListener('abort', cancelled) }
    }, { prepend: true })
    ctx.effect(() => async () => {
      this.stopping = true
      await this.pause()
      await Promise.all([...this.owners.values()].map(release => release()))
    }, 'office device control')
  }

  private async acquire(agent: Agent): Promise<void> {
    if (this.lease) {
      if (this.lease.agent !== agent) throw new Error('Another office task controls the desktop')
      return this.lease.ready
    }
    if (!this.owners.has(agent)) {
      this.owners.set(agent, agent.ctx.effect(() => async () => {
        this.owners.delete(agent)
        if (this.lease?.agent === agent) await this.pause()
      }, 'office desktop owner'))
    }
    const ready = Promise.withResolvers<void>(), stop = Promise.withResolvers<void>()
    const closed = withFileLock(join(tmpdir(), 'dsh-office-desktop'), async () => { ready.resolve(); await stop.promise }, { waitMs: 0 })
    const lease = { agent, ready: ready.promise, closed, release: stop.resolve }
    this.lease = lease
    void closed.then(() => { if (this.lease === lease) this.lease = undefined }, (error: unknown) => {
      if (this.lease === lease) this.lease = undefined
      ready.reject(error)
    })
    await ready.promise
  }

  private stopAfterFailure(): void {
    void this.pause().catch((error: unknown) => { this.ctx.logger.warn('Office desktop release failed: ' + String(error)) })
  }

  private pause(): Promise<void> {
    this.pauseRevision++
    this.paused = true
    this.lifetime.abort()
    return this.draining ??= Promise.resolve().then(async () => {
      await Promise.allSettled(this.active)
      const lease = this.lease
      lease?.release()
      await lease?.closed
    }).finally(() => { this.draining = undefined })
  }
}
