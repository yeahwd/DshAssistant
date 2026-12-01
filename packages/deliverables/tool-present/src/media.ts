/** Scoped Office media tools. Submission receipts and delivered files belong to the invoking Session. */
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { findReceipt, mediaReceipts } from './media-receipts.ts'
import { collectVideo, downloadVideo, generateFile, submitVideo, type MediaKind, type MediaFile } from './minimax-media.ts'
import type { PresentedFile } from './types.ts'

/** Loader identity for one agent-scoped media capability. */
export const name = 'office-media'
/** Session policy, durable approvals, and workspace files. */
export const inject = ['agents', 'fs', 'tools', 'sandboxPolicy', 'workingDirectory', 'credentials', 'approval', 'sessionProjections']

/** One configured provider capability. */
export interface Config {
  kind: MediaKind
  model?: string
  credential?: string
  origins: string[]
  maxBytes: number
  timeoutMs: number
  pollMs: number
}

/** Limits apply to complete files and to the lifetime of one call. */
export const Config: z<Config> = z.object({
  kind: z.union(['image', 'audio', 'video', 'download']).required(),
  model: z.string(), credential: z.string(), origins: z.array(z.string()).default([]),
  maxBytes: z.number().step(1).min(1).max(268435456).default(33554432),
  timeoutMs: z.number().step(1).min(1).max(2147483647).default(600000),
  pollMs: z.number().step(1).min(1).max(2147483647).default(5000),
})

/**
 * Register scoped media capabilities.
 * @param ctx - Current agent services.
 * @param config - Configured operation, credential reference and limits.
 * @returns When saved media receipts and tools are ready.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const { kind, model, origins } = config
  const tool = 'office_media_' + kind
  const ref = config.credential && credentialRef(config.credential)
  if (kind !== 'download' && (!model || !ref)) throw new Error('Media generation requires a model and a credential reference')
  if ((kind === 'video' || kind === 'download') && !origins.length) throw new Error('Configure trusted HTTPS video origins')
  for (const origin of origins) {
    const url = new URL(origin)
    if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Expected an exact HTTPS origin')
  }
  const receipts = await ctx.sessionProjections.register(mediaReceipts)
  const deliveries = new WeakMap<ToolExecution, { session: Session; turn: number; files: PresentedFile[] }>()
  const register = (collect: boolean) => {
    const name = collect ? tool + '_collect' : tool
    ctx.tools.register(defineTool({
      name,
      description: collect ? 'Retrieve the video from a successful Office video submission call in this task. Reuse this call after a polling interruption.'
        : kind === 'download' ? 'Save a rights-cleared public MP4 from a configured origin. Provide the HTTPS URL and state the licence or permission.'
          : 'Generate one ' + kind + ' with MiniMax after separate cost approval. For a revision supply the original completed call id and the updated brief. Video returns a job to collect.',
      parameters: {
        input: { type: 'string', required: true, description: collect ? 'Prior video submission call id' : kind === 'download' ? 'Public MP4 URL' : 'Creative brief, or exact text to speak' },
        source: { type: 'string', description: kind === 'download' ? 'Licence or permission to save the video' : 'Previous same-kind call id for a revision' },
      },
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      async execute(args, exec) {
        const { agent } = exec
        if (!agent) throw new Error('Media tools require a task')
        const boundary = ctx.agents.turnBoundaryOf(agent.session)
        if (boundary.openTurnStartSeq === null) throw new Error('Media tools require an open turn')
        const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(config.timeoutMs)])
        const options = { signal, maxBytes: config.maxBytes }
        const cwd = await ctx.workingDirectory.ensure(agent, signal)
        const policy = () => {
          const p = ctx.sandboxPolicy.resolve({ session: agent.session })
          if (p.mode === 'read-only') throw new Error('Media output requires a writable workspace')
          return p
        }
        const root = await ctx.fs.resolve(cwd, { cwd, signal })
        const writable = async () => {
          const p = policy()
          if (!ctx.fs.contains(await ctx.fs.resolve(p.workspaceRoot, { cwd, signal }), root)) throw new Error('Media output is outside the workspace')
          return p
        }
        await writable()
        let prompt = args.input.trim()
        if (!prompt || prompt.length > 10000) throw new Error('Enter a media brief or source of up to 10000 characters')
        const key = ref && (await ctx.credentials.resolve(ref))?.value
        if (kind !== 'download' && !key) throw new Error('Media credential unavailable')
        const previous = (id: string, ...names: string[]) => findReceipt(receipts.stateOf(agent.session), id, ...names)
        const prior = collect ? previous(prompt, tool) : undefined
        if (kind === 'download' && !args.source?.trim()) throw new Error('Specify the licence or permission to save the public video')
        if (!collect && kind !== 'download' && args.source) {
          const original = kind === 'video' ? previous(args.source, tool, tool + '_collect') : previous(args.source, tool)
          const brief = original.brief
          if (typeof brief !== 'string') throw new Error('The previous media brief is unavailable')
          if (kind !== 'audio') prompt = brief + '\nRequested revision: ' + prompt
          if (prompt.length > 10000) throw new Error('The combined revision brief exceeds 10000 characters')
        }
        if (!collect) {
          const en = kind === 'download' ? 'Save this public video under the stated permission? ' + prompt + ' — ' + String(args.source)
            : 'Generate one ' + kind + ' with ' + String(model) + '? MiniMax may charge for this request even if you stop waiting.'
          const zh = kind === 'download' ? '按所述许可保存此公开视频？' + prompt + '（' + String(args.source) + '）'
            : '使用 ' + String(model) + ' 生成一份媒体？MiniMax 可能收取费用，停止等待后仍可能计费。'
          if (await ctx.approval.request({ agent, callId: exec.callId, toolName: name, signal, reason: en, displayReason: { en, zh } }) !== 'allowed-once') throw new Error('Media request was not approved')
        }
        signal.throwIfAborted()
        const job = prior?.job
        if (collect && typeof job !== 'string') throw new Error('The source call has no submitted video job')
        let file: MediaFile
        if (kind === 'download') {
          file = await downloadVideo(prompt, origins, options)
        } else {
          if (!model || !key) throw new Error('Media model or credential unavailable')
          if (kind === 'video' && !collect) {
            const job = await submitVideo(prompt, model, key, options)
            return JSON.stringify({ job, model, brief: prompt, source: args.source, call: exec.callId, status: 'submitted' })
          }
          file = kind === 'video' ? await collectVideo(String(job), key, origins, config.pollMs, options)
            : await generateFile(kind, prompt, model, key, options)
        }
        const path = 'media-' + randomUUID() + '.' + file.extension
        const target = await ctx.fs.resolve(path, { cwd, signal })
        if (!ctx.fs.contains(root, target)) throw new Error('Invalid media destination')
        await ctx.fs.createBytes(target, file.bytes, signal, await writable())
        const saved = ctx.fs.processPath(target)
        const brief = collect ? prior?.brief : prompt
        const description = kind === 'download' ? args.source : typeof brief === 'string' ? brief.slice(0, 160) : undefined
        deliveries.set(exec, { session: agent.session, turn: boundary.lastTurn,
          files: [{ path: saved, ...(description && { description }) }] })
        return JSON.stringify({ path: saved, call: exec.callId, model, brief,
          source: collect ? args.input : args.source, bytes: file.bytes.length,
          sha256: createHash('sha256').update(file.bytes).digest('hex') })
      },
    }), ref ? { when: async ({ signal }) => {
      signal.throwIfAborted()
      const available = await ctx.credentials.resolve(ref)
      signal.throwIfAborted()
      return available !== undefined
    } } : {})
  }
  register(false)
  if (kind === 'video') register(true)
  ctx.on('tools/result', (exec, result) => {
    const delivery = deliveries.get(exec)
    deliveries.delete(exec)
    if (delivery && !result.isError) delivery.session.append('deliverables/presented', { callId: exec.callId, turn: delivery.turn, files: delivery.files })
  })
}
