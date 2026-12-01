/** Result notifications for active native registrations. Directory sessions end on worker identity restart. */
import type { Context } from '@deepseek-ai/cordis'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { JobError, type Jobs } from '../jobs.ts'
import type { PushDevice, PushSender } from './push-providers.ts'

type Directory = Pick<Context['workplace']['directory'], 'self' | 'lifetime'>
type History = Pick<Jobs, 'mobileHistory'>
type Registration = {
  device: PushDevice
  session: string
  stop: AbortController
  forget: () => void
  // Each completed task is suppressed after acceptance or uncertain handoff.
  completed: Set<string>
  retries: Map<string, number>
}
const keyOf = (d: PushDevice) => d.platform + '/' + d.token

/** Sends only task identifiers and keeps OS registrations in memory for the current login lifetime. */
export class NativePush {
  private readonly devices = new Map<string, Registration>()

  constructor(
    private readonly directory: Directory,
    private readonly history: History,
    private readonly senders: Partial<Record<PushDevice['platform'], PushSender>>,
    private readonly retryMs: number,
    private readonly report: (platform: PushDevice['platform'], outcome: 'retry' | 'unknown') => void,
  ) {}

  /** Link a platform token to its live login, rotating a previous device token for the same login.
   * @param session Workplace session bearer.
   * @param device Validated native token.
   */
  register(session: string, device: PushDevice): void {
    const actor = this.directory.self(session)
    if (!this.senders[device.platform]) throw new JobError(503, 'push-platform-unavailable')
    const key = keyOf(device)
    const existing = this.devices.get(key)
    if (existing?.session === session) return
    if (existing) throw new JobError(409, 'push-device-already-registered')
    for (const entry of this.devices.values()) {
      if (entry.device.platform === device.platform && entry.session === session) entry.forget()
    }
    const lifetime = this.directory.lifetime(session, actor.org)
    const stop = new AbortController()
    const forget = () => {
      if (stop.signal.aborted) return
      stop.abort()
      lifetime.removeEventListener('abort', forget)
      this.devices.delete(key)
    }
    const completed = new Set(
      this.history
        .mobileHistory(actor)
        .filter(job => job.state === 'succeeded')
        .map(job => job.id),
    )
    this.devices.set(key, { device, session, stop, forget, completed, retries: new Map() })
    lifetime.addEventListener('abort', forget, { once: true })
  }

  /** Stop this login's native registration. Missing or foreign registrations are invisible.
   * @param session Authenticated session.
   * @param device OS registration to release.
   */
  unregister(session: string, device: PushDevice): void {
    this.directory.self(session)
    const entry = this.devices.get(keyOf(device))
    if (entry?.session === session) entry.forget()
  }

  /** Check completed jobs for enrolled devices. The owner serializes ticks.
   * @returns Resolves after each attempted delivery receives a disposition.
   */
  async tick(): Promise<void> {
    for (const entry of [...this.devices.values()]) {
      if (entry.stop.signal.aborted) continue
      const auth = () => this.directory.self(entry.session)
      let rows: ReturnType<History['mobileHistory']>
      try {
        rows = this.history.mobileHistory(auth())
      } catch (error) {
        if (!(error instanceof AccessError)) throw error
        entry.forget()
        continue
      }
      for (const job of rows) {
        if (job.state !== 'succeeded' || entry.completed.has(job.id) || (entry.retries.get(job.id) ?? 0) > Date.now())
          continue
        const { platform, token } = entry.device
        const sender = this.senders[platform]
        if (!sender) throw new Error('Registered push platform unavailable')
        let delivery
        try {
          delivery = await sender.send(token, job.id, entry.stop.signal, auth)
        } catch (_beforeSend) {
          // The transport returns unknown after a handoff. Throws indicate a local preparation or credential error.
          delivery = { state: 'retry', afterMs: 0 } as const
        }
        if (this.devices.get(keyOf(entry.device)) !== entry) break
        if (delivery.state === 'invalid-device') {
          entry.forget()
          break
        }
        if (delivery.state === 'retry') {
          entry.retries.set(job.id, Date.now() + Math.max(this.retryMs, delivery.afterMs))
          this.report(platform, 'retry')
        } else {
          entry.retries.delete(job.id)
          entry.completed.add(job.id)
          if (delivery.state === 'unknown') this.report(platform, 'unknown')
        }
      }
    }
  }

  /** Abort active deliveries and release all platform connections on plugin disposal. */
  close(): void {
    for (const entry of this.devices.values()) entry.forget()
    for (const sender of Object.values(this.senders)) sender.close()
  }
}
