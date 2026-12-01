/** Authenticated OpenAI-compatible inference over the private workplace origin. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UsageReceipt, type Reconciliation } from './reconciliation.ts'
import { pipeline } from 'node:stream/promises'
import type { Directory } from './access.ts'
import { AccessError } from './access.ts'
import type { WorkplaceModels } from './models.ts'

/** Serve an employee catalog or forward an authorized inference request.
 * @param req Client request.
 * @param res Private response.
 * @param path Requested gateway path.
 * @param models Server-owned catalog.
 * @param directory Live membership.
 * @param limits Deployment request limits.
 * @param ledger Deployment usage ledger.
 * @returns After the catalog or inference stream finishes.
 */
export async function modelGateway(req: IncomingMessage, res: ServerResponse, path: string, models: WorkplaceModels,
  directory: Directory, limits: { bodyBytes: number; timeoutMs: number }, ledger?: Reconciliation): Promise<void> {
  const grant = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/u)?.[1] ?? ''
  if (path === '/v1/models' && req.method === 'GET') {
    const data = models.catalog(directory, grant)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ object: 'list', data }))
    return
  }
  if (path !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404).end(); return }
  models.catalog(directory, grant)
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') throw new AccessError(400)
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    if (!Buffer.isBuffer(part) || (size += part.length) > limits.bodyBytes) throw new AccessError(400)
    parts.push(part)
  }
  let body: unknown
  try { body = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new AccessError(400) }
  if (!body || typeof body !== 'object' || !('model' in body) || !('messages' in body) || !Array.isArray(body.messages)) throw new AccessError(400)
  const { row, signal, user, member } = models.inference(directory, grant, body.model)
  const payload: Record<string, unknown> = { model: row.upstream, messages: body.messages }
  for (const field of ['stream','stream_options','tools','tool_choice','parallel_tool_calls','temperature','top_p','stop',
    'response_format','reasoning_effort','frequency_penalty','presence_penalty','max_tokens','max_completion_tokens']) {
    if (Object.hasOwn(body, field)) payload[field] = Reflect.get(body, field)
  }
  for (const field of ['max_tokens','max_completion_tokens']) {
    const limit = payload[field]
    if (limit !== undefined && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > row.maxTokens)) throw new AccessError(400)
  }
  if (payload.max_tokens === undefined && payload.max_completion_tokens === undefined) payload.max_tokens = row.maxTokens
  const header=(name:string) => { const value=req.headers[name]; if (Array.isArray(value)) throw new AccessError(400); return value }
  const attempt=await ledger?.begin(member,row.id,header('x-workplace-request'),header('x-workplace-assistant'))
  if (attempt) res.setHeader('x-workplace-request',attempt.request)
  const usage=new UsageReceipt(payload.stream===true,limits.bodyBytes)
  let outcome:'completed'|'failed'|'interrupted'='interrupted'
  const stop = new AbortController()
  const disconnect = () => { stop.abort() }
  res.once('close', disconnect)
  try {
    const upstream = await fetch(row.base + '/chat/completions', { method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', ...(row.key ? { authorization: 'Bearer ' + row.key } : {}) },
      body: JSON.stringify(payload), signal: AbortSignal.any([signal, stop.signal, AbortSignal.timeout(limits.timeoutMs)]) })
    const type = upstream.headers.get('content-type')?.split(';')[0]?.trim()
    if (!upstream.ok || !upstream.body || type !== (payload.stream === true ? 'text/event-stream' : 'application/json')) {
      outcome='failed'
      await upstream.body?.cancel()
      res.writeHead(upstream.status === 429 ? 429 : 502, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: 'Workplace model service could not complete the request' } }))
      return
    }
    res.writeHead(200, { 'content-type': type })
    await pipeline(usage.observe(upstream.body), res)
    outcome='completed'
    await directory.recordFirstCall(user)
  } finally { stop.abort(); res.off('close', disconnect); if (attempt) await ledger?.finish(attempt,outcome,usage) }
}
