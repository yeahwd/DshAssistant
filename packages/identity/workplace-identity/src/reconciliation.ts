/** Redacted per-attempt model receipts and scoped projections of the worker ledger. */
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import { z } from 'zod'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { GroupOffice } from './group.ts'
import { AccessError, type Directory } from './access.ts'

const attempt = z.object({
  id: z.uuidv4(),
  request: z.string(),
  org: z.string(),
  user: z.string(),
  department: z.string().nullable(),
  resource: z.string(),
  assistant: z.uuidv4().nullable(),
  at: z.iso.datetime(),
  state: z.enum(['pending', 'completed', 'failed', 'interrupted']),
  receipt: z.string().nullable(),
  tokens: z.int().nonnegative().nullable(),
})
type Attempt = z.infer<typeof attempt>
type Key = Branded<'WorkplaceModelAttempt'>
/** A separate durable row for every admitted upstream request. */
export const reconciliationDomain = defineDomain({
  name: 'workplace_model_attempts',
  version: 1,
  layout: 'per-record',
  tables: { attempts: domainTable<Key, Attempt>(attempt) },
})

/** Worker-owned projections contain internal units at their pinned rate version. */
export interface WorkerEntry {
  id: string
  user: string
  department: string | null
  state: string
  units: number | null
  reserved: number | null
  rate: string | null
  at: string | null
}

/** Observe bounded JSON documents or individual SSE lines while preserving response bytes. */
export class UsageReceipt {
  private parts: string[] = []
  private bytes = 0
  private oversized = false
  private decoder = new StringDecoder('utf8')
  /** Provider response identifier, when reported. */
  receipt: string | null = null
  /** Reported total, including a genuine zero. */
  tokens: number | null = null
  constructor(
    private readonly stream: boolean,
    private readonly maxBytes: number,
  ) {}
  private parse(text: string) {
    try {
      const item: unknown = JSON.parse(text)
      if (!item || typeof item !== 'object') return
      if ('id' in item && typeof item.id === 'string' && /^[a-zA-Z0-9_.:-]{1,180}$/u.test(item.id))
        this.receipt = item.id
      const count =
        'usage' in item && item.usage && typeof item.usage === 'object' && 'total_tokens' in item.usage
          ? item.usage.total_tokens
          : undefined
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) this.tokens = count
    } catch (_invalidJson) {
      /* Keep absent provider counts unknown. */
    }
  }
  private accept(text: string) {
    const segments = this.stream ? text.split('\n') : [text]
    for (const [index, segment] of segments.entries()) {
      if (!this.oversized) {
        this.bytes += Buffer.byteLength(segment)
        if (this.bytes > this.maxBytes) {
          this.oversized = true
          this.parts = []
        } else if (segment) this.parts.push(segment)
      }
      if (index < segments.length - 1) this.line()
    }
  }
  private line() {
    if (!this.oversized) {
      const text = this.parts.join('')
      if (!this.stream) this.parse(text)
      else if (text.startsWith('data:')) this.parse(text.slice(5).trim())
    }
    this.oversized = false
    this.parts = []
    this.bytes = 0
  }
  /** Forward each original byte while collecting the provider's final usage.
   * @param source Upstream HTTP response body.
   * @returns Unchanged chunks for the client.
   */
  async *observe(source: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
    for await (const chunk of source) {
      this.accept(this.decoder.write(Buffer.from(chunk)))
      yield chunk
    }
    this.accept(this.decoder.end())
    this.line()
  }
}

/** Queries can open only companies within the acting administrator or auditor's current scope. */
export class Reconciliation {
  constructor(
    private readonly db: Domain<typeof reconciliationDomain>,
    private readonly directory: Directory,
    private readonly group: GroupOffice,
  ) {}
  /** Persist an attempt before contacting the upstream provider.
   * @param member Authorized model caller.
   * @param resource Selected server-owned model identifier.
   * @param request Optional caller correlation identifier.
   * @param assistant Optional live assistant release using this model.
   * @returns Durable attempt.
   */
  async begin(
    member: ReturnType<Directory['self']>,
    resource: string,
    request?: string,
    assistant?: string,
  ): Promise<Attempt> {
    if (request && !/^[A-Za-z0-9._-]{1,100}$/u.test(request)) throw new AccessError(400)
    if (assistant && !this.group.acceptsModel(member, assistant, resource)) throw new AccessError(403)
    const id = randomUUID()
    const row: Attempt = {
      id,
      request: request || id,
      org: member.org,
      user: member.user,
      department: this.group.departmentOf(member.org, member.user) ?? null,
      resource,
      assistant: assistant || null,
      at: new Date().toISOString(),
      state: 'pending',
      receipt: null,
      tokens: null,
    }
    await this.db.table('attempts').put(id as Key, row)
    return row
  }
  /** Persist a provider outcome without recording prompts or generated content.
   * @param row Admitted attempt.
   * @param state Observed transport outcome.
   * @param usage Provider evidence, when present.
   */
  async finish(row: Attempt, state: Exclude<Attempt['state'], 'pending'>, usage: UsageReceipt):Promise<void> {
    await this.db.table('attempts').put(row.id as Key, { ...row, state, tokens: usage.tokens, receipt: usage.receipt })
  }
  /** Supply redacted attempt references to a company-authorized audit consumer.
   * @param org Authorized company.
   * @returns Attempt count, timestamps and outcome references.
   */
  diagnostics(org:string):{ records:number;events:{ id:string;action:string;at:string }[] } {
    const events=Array.from(this.db.table('attempts').entries(),([,row])=>row).filter(r=>r.org===org).map(r=>({ id:r.id,action:r.state,at:r.at }))
    return { records:events.length,events }
  }
  /** Project only authorized raw rows and totals, retaining unknowns and duplicate provider receipts.
   * @param token Current login.
   * @param org Requested company.
   * @returns Redacted, authorized model and worker records.
   */
  entries(token: string, org: string): { org:string;models:Attempt[];workers:WorkerEntry[]|null } {
    if (!this.directory.permitsModule(token, org, 'usage.read')) this.directory.auditRecords(token, org)
    const models = Array.from(this.db.table('attempts').entries(), ([, row]) => row)
      .filter(row => row.org === org)
      .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    const workers = this.group.resources().jobs?.entries?.(org) ?? null
    return { org, models, workers }
  }
}
