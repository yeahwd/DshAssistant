/** Account-owned IM bindings, durable delivery identities and verified job results. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { AccessError } from '@deepseek-ai/dsh-workplace-identity'
import { Jobs, JobError } from '../jobs.ts'
import { expertId, inputSchema, type ChannelProvider, type ChannelSettings, type IncomingDocument } from './feishu.ts'

type Directory = Context['workplace']['directory']
type Member = ReturnType<Directory['self']>
type Key = Branded<'WorkplaceChannelKey'>
const key = (...parts: string[]) => JSON.stringify(parts) as Key
type Expert = z.infer<typeof expertId>
const grant = z.object({ expert: expertId.optional(), id: z.uuidv4(), generation: z.int().nonnegative(), since: z.int().nonnegative() })
const receipt = z.object({
  id: z.uuidv4(),
  route: z.string(),
  grant: z.uuidv4(),
  org: z.string(),
  user: z.string(),
  message: z.string(),
  state: z.enum(['pending', 'running', 'sending', 'delivered', 'review', 'denied']),
  input: inputSchema.nullable(),
  replyId: z.string().nullable(),
})
type Record = z.infer<typeof receipt>
/** Account activations and original message receipts in the worker's private database. */
export const channelDomain = defineDomain({
  name: 'workplace_channels',
  version: 1,
  layout: 'per-record',
  tables: { grants: domainTable<Key, z.infer<typeof grant>>(grant), messages: domainTable<Key, Record>(receipt) },
})
/** One writer accepts private messages; the worker owns execution and immutable results. */
export class ChannelGateway {
  private tail = Promise.resolve()
  private readonly routes
  constructor(
    private readonly db: Domain<typeof channelDomain>,
    private readonly directory: Directory,
    private readonly jobs: Jobs,
    private readonly settings: ChannelSettings,
    private readonly provider: ChannelProvider,
    private readonly maxPending: number,
    private readonly maxBytes: number,
  ) {
    this.routes = settings.routes.map(value => ({
      ...value,
      key: key(
        settings.apiOrigin,
        settings.appId,
        settings.tenant,
        value.openId,
        value.chatId,
        value.org,
        value.user,
        value.expert,
        String(value.attachments),
      ),
    }))
  }
  private get grants() {
    return this.db.table('grants')
  }
  private get messages() {
    return this.db.table('messages')
  }
  private write<T>(fn: () => Promise<T>) {
    const result = this.tail.then(fn)
    this.tail = result.then(
      () => {},
      () => {
        /* The caller owns a rejected write. */
      },
    )
    return result
  }
  private routeFor(member: Member) {
    return this.routes.find(r => r.org === member.org && r.user === member.user)
  }
  /** Show only the current account's route and delivery states.
   * @param member Authenticated local member.
   * @returns Binding, supported capabilities and account-scoped delivery receipts.
   */
  view(member: Member): {
    chat: string | null
    bound: boolean
    attachments: boolean
    experts: Expert[]
    expert: Expert | null
    items: { id: string; state: Record['state'] }[]
  } {
    const route = this.routeFor(member)
    const active = route && this.grants.get(route.key)
    return {
      experts: route ? [...new Set([route.expert, ...route.additionalExperts ?? []])] : [],
      expert: active?.expert ?? route?.expert ?? null,
      chat: route?.chatId ?? null,
      attachments: route?.attachments ?? false,
      bound: !!active && active.generation === this.directory.admittedEnrollment(member.org, member.user).generation,
      items: Array.from(this.messages.entries(), ([, row]) => row)
        .filter(r => r.org === member.org && r.user === member.user)
        .map(({ id, state }) => ({ id, state })),
    }
  }
  /** Confirm or remove the operator-provisioned sender mapping for this member.
   * @param auth Live member login.
   * @param selected Requested operator-enabled document expert.
   * @param enable Whether to enable the mapped chat.
   */
  bind(auth: () => Member, enable: boolean, selected?: Expert): Promise<void> {
    return this.write(async () => {
      const a = auth(),
        r = this.routeFor(a)
      if (!r) throw new AccessError(403)
      if (!enable) {
        await this.grants.delete(r.key)
        return
      }
      const { generation } = this.directory.admittedEnrollment(a.org, a.user)
      const expert = selected ?? r.expert
      if (expert !== r.expert && !r.additionalExperts?.includes(expert)) throw new AccessError(403)
      const current = this.grants.get(r.key)
      if (current?.generation !== generation || (current.expert ?? r.expert) !== expert) {
        await this.grants.put(r.key, { id: randomUUID(), generation, since: Date.now(), expert })
      }
    })
  }
  /** Acknowledge after committing one original message, even if the platform assigns a different event ID on retry.
   * @param item Verified direct message in the configured tenant and application.
   */
  receive(item: IncomingDocument): Promise<void> {
    return this.write(async () => {
      const r = this.routes.find(r => r.openId === item.sender && r.chatId === item.chat)
      if (!r) return
      const g = this.grants.get(r.key)
      if (!g || item.createdAt < g.since || (item.input.kind === 'file' && !r.attachments)) return
      if (item.input.kind === 'text' && Buffer.byteLength(item.input.text) > this.maxBytes)
        throw new JobError(413, 'document-too-large')
      const messageKey = key(this.settings.apiOrigin, this.settings.appId, this.settings.tenant, item.message)
      if (this.messages.get(messageKey)) return
      if (this.directory.admittedEnrollment(r.org, r.user).generation !== g.generation) return
      if (
        Array.from(this.messages.entries()).filter(([, m]) => ['pending', 'running', 'sending'].includes(m.state))
          .length >= this.maxPending
      )
        throw new JobError(429, 'channel-busy')
      await this.messages.put(messageKey, {
        id: randomUUID(),
        org: r.org,
        user: r.user,
        grant: g.id,
        route: r.key,
        message: item.message,
        state: 'pending',
        input: item.input,
        replyId: null,
      })
    })
  }
  private actor(row: Record) {
    const r = this.routes.find(r => r.key === row.route)
    const g = r && this.grants.get(r.key)
    const { member, generation } = this.directory.admittedEnrollment(row.org, row.user)
    if (!g || g.id !== row.grant || g.generation !== generation) throw new AccessError(403)
    const selected = g.expert ?? r.expert
    if (selected !== r.expert && !r.additionalExperts?.includes(selected)) throw new AccessError(403)
    return member
  }
  /** Advance accepted messages on the worker's single reconciliation clock. Unknown reply outcomes require operator review. */
  async tick(): Promise<void> {
    for (const [k, row] of this.messages.entries()) {
      if (row.state === 'delivered' || row.state === 'denied' || row.state === 'review') continue
      let next: Record
      try {
        next = await this.advance(row)
      } catch (error) {
        if (error instanceof JobError && error.status === 429) continue
        if (!(error instanceof AccessError || error instanceof JobError)) throw error
        next = { ...row, state: error instanceof AccessError ? 'denied' : 'review', input: null }
      }
      if (next !== row) await this.messages.put(k, next)
    }
  }
  private async advance(row: Record): Promise<Record> {
    if (row.state === 'sending') return { ...row, state: 'review' }
    const auth = () => this.actor(row)
    const a = auth()
    const route = this.routes.find(candidate => candidate.key === row.route)
    if (!route) throw new AccessError(403)
    const expert = this.grants.get(route.key)?.expert ?? route.expert
    if (row.state === 'pending') {
      if (!row.input) throw new JobError(409, 'missing-channel-input')
      let text: string
      if (row.input.kind === 'file') {
        try {
          text = await this.provider.attachment(row.message, row.input.key, auth)
        } catch (error) {
          if (error instanceof AccessError) throw error
          throw new JobError(502, 'attachment-unavailable')
        }
      } else text = row.input.text
      if (expert === 'open-task-lines') {
        const openItems = text.split(/\r\n?|\n/u).filter(line => /^\s*[-*+] \[ \](?:\s|$)/u.test(line))
        text = openItems.map(line => line + '\n').join('')
      }
      await this.jobs.submit(auth, row.id, { text, delaySeconds: 0 })
      return { ...row, input: null, state: 'running' }
    }
    const job = this.jobs.status(a, row.id)
    if (job.state === 'review' || job.state === 'cancelled') return { ...row, state: 'review' }
    if (job.state !== 'succeeded') return row
    const [bytes, lines, words, hash] = this.jobs.artifact(a, row.id).text.trimEnd().split(' ')
    if (!bytes || !lines || !words || !hash) throw new JobError(409, 'invalid-worker-result')
    const report = expert === 'open-task-lines' ? [
      '未勾选任务行 / Open task lines', lines, 'SHA-256  ' + hash,
    ].join('\n') : [
      '文档统计 / Document statistics',
      '字节 / Bytes  ' + bytes,
      '换行 / Newlines  ' + lines,
      '词数 / Words  ' + words,
      'SHA-256  ' + hash,
    ].join('\n')
    const k = key(this.settings.apiOrigin, this.settings.appId, this.settings.tenant, row.message)
    await this.messages.put(k, { ...row, state: 'sending' })
    let replyId: string
    try {
      replyId = await this.provider.reply(row.message, row.id, report, auth)
    } catch (error) {
      if (error instanceof AccessError) throw error
      return { ...row, state: 'review' }
    }
    return { ...row, state: 'delivered', replyId }
  }
}
