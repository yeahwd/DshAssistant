/** Private ONLYOFFICE delivery routes for bounded, versioned Word working copies. */
import { createHash, randomUUID } from 'node:crypto'
import { addAbortSignal, Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { WordCopyId, WordLaunch, WordSource } from '@deepseek-ai/dsh-document-edit'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { SignJWT, jwtVerify } from 'jose'
import { unzipSync } from 'fflate'
import { checkPresentationSave, inspectPresentation, type SlideInventory } from './presentation.ts'
import { inspectWorkbook, type WorkbookInventory } from './workbook.ts'

/** Private editor deployment and working-copy limits. */
export interface Config {
  /** Trusted HTTPS origin serving the ONLYOFFICE SDK and exports. */
  editorOrigin: string
  /** HTTPS origin at which the editor can reach the file and callback routes. */
  deliveryOrigin: string
  /** Environment variable holding the shared HS256 signing secret. */
  secretEnv: string
  /** Maximum lifetime in milliseconds of a working-copy grant. */
  leaseMs: number
  /** Maximum number of concurrent file grants. */
  maxOpenFiles: number
  /** Maximum bytes in one source or exported package. */
  maxFileBytes: number
  /** Largest rectangular selection available to the model. */
  maxRangeCells: number
  /** Maximum drawings per presentation review. */
  maxSlideElements: number
  /** Deadline in milliseconds for file delivery and save requests. */
  requestTimeoutMs: number
}
const count = () => z.number().step(1).min(1).required()
export const Config: z<Config> = z.object({
  editorOrigin: z.string().required(), deliveryOrigin: z.string().required(), secretEnv: z.string().required(),
  leaseMs: count(), maxOpenFiles: count(), maxFileBytes: count(), requestTimeoutMs: count(),
  maxSlideElements: z.number().step(1).min(1).max(256).default(32),
  maxRangeCells: z.number().step(1).min(1).max(4096).default(256),
})
/** The editor provider and HTTP routes share a plugin lifetime. */
export const inject = ['documentEdit', 'webServer']

function origin(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') throw new Error('Expected a private HTTPS origin')
  return url.origin
}

async function bounded(chunks: AsyncIterable<Uint8Array>, max: number, signal: AbortSignal): Promise<Buffer> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const chunk of chunks) {
    signal.throwIfAborted()
    size += chunk.length
    if (size > max) throw new Error('Word editor response exceeds its configured limit')
    parts.push(chunk)
  }
  return Buffer.concat(parts, size)
}

/** Check for the required DOCX package parts without expanding document contents.
 * @param bytes Complete package.
 */
export function checkPackage(bytes: Uint8Array): void {
  const required = new Set(['[Content_Types].xml', '_rels/.rels', 'word/document.xml'])
  const found = new Set<string>()
  unzipSync(bytes, { filter(entry) {
    if (required.has(entry.name)) {
      if (entry.originalSize === 0 || found.has(entry.name)) throw new Error('Invalid Word package part')
      found.add(entry.name)
    }
    if (entry.name.toLowerCase().endsWith('/vbaproject.bin')) throw new Error('Macro-enabled Word packages are unsupported')
    return false
  } })
  if (found.size !== required.size) throw new Error('Expected a DOCX package')
}

interface Lease {
  presentation?: SlideInventory
  workbook?: WorkbookInventory
  savedDigest?: string
  source: WordSource
  expiresAt: number
  token: string
  pending: Promise<void>
  delivered: boolean
  closed: boolean
}
const route = '/office-word'
const workbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const slideMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/**
 * Register signed working copies and authenticated save callbacks.
 * @param ctx Host context.
 * @param config Private deployment and resource limits.
 */
export function apply(ctx: Context, config: Config): void {
  const editorOrigin = origin(config.editorOrigin)
  const deliveryOrigin = origin(config.deliveryOrigin)
  const secret = process.env[config.secretEnv]
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('The Word editor requires a configured JWT secret of at least 32 bytes')
  const signingKey = new TextEncoder().encode(secret)
  const leases = new Map<string, Lease>()
  const lifetime = new AbortController()
  const timeout = () => AbortSignal.any([lifetime.signal, AbortSignal.timeout(config.requestTimeoutMs)])
  function lookup(key: string): Lease {
    const lease = leases.get(key)
    if (!lease || lease.expiresAt <= Date.now() || lifetime.signal.aborted) throw new Error('Word working copy expired')
    return lease
  }
  ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.allSettled(Array.from(leases.values(), lease => lease.pending))
    leases.clear()
  })
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: route, async handler(req, res) {
    const signal = timeout()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const parts = new URL(req.url ?? '/', deliveryOrigin).pathname.split('/')
    try {
      const [, , key, token, action] = parts
      if (!key) throw new Error('Missing Word grant')
      const lease = lookup(key)
      if (parts.length !== 5 || token !== lease.token) throw new Error('Unknown Word grant')
      if (req.method === 'GET' && (lease.workbook || lease.presentation) && lease.savedDigest && action === lease.savedDigest && lease.source.readCopy) {
        const bytes = await lease.source.readCopy(action, signal)
        lookup(key)
        if (createHash('sha256').update(bytes).digest('hex') !== action) throw new Error('Workbook copy changed')
        res.writeHead(200, { 'Content-Type': lease.presentation ? slideMime : workbookMime,
          'Content-Disposition': lease.presentation ? 'attachment; filename="presentation.pptx"' : 'attachment; filename="workbook.xlsx"', 'X-Content-Type-Options': 'nosniff' }).end(bytes)
        return
      }
      if (req.method === 'GET' && action === 'source') {
        const bytes = await lease.source.read(signal)
        lookup(key)
        if (lease.presentation) inspectPresentation(bytes, config.maxFileBytes)
        else if (lease.workbook) inspectWorkbook(bytes, config.maxFileBytes)
        else checkPackage(bytes)
        lease.delivered = true
        res.writeHead(200, { 'Content-Type': lease.presentation ? slideMime : lease.workbook ? workbookMime : wordMime, 'X-Content-Type-Options': 'nosniff' }).end(bytes)
        return
      }
      if (req.method !== 'POST' || action !== 'callback') throw new Error('Unknown Word route')
      const payload: unknown = JSON.parse((await bounded(addAbortSignal(signal, req), 65536, signal)).toString('utf8'))
      const header = req.headers.authorization
      const jwt = payload !== null && typeof payload === 'object' && 'token' in payload && typeof payload.token === 'string'
        ? payload.token : header?.startsWith('Bearer ') ? header.slice(7) : undefined
      if (!jwt) throw new Error('Missing callback signature')
      const verified = await jwtVerify(jwt, signingKey, { algorithms: ['HS256'] })
      const data: unknown = verified.payload.payload ?? verified.payload
      if (data === null || typeof data !== 'object' || !('key' in data) || data.key !== key || !('status' in data)) throw new Error('Invalid callback')
      if (lease.source.previewOnly && (data.status === 2 || data.status === 6)) {
        if (data.status === 2) leases.delete(key)
      } else if (data.status === 2 || data.status === 6) {
        if (!('url' in data) || typeof data.url !== 'string') throw new Error('Missing export')
        const url = new URL(data.url)
        if (url.origin !== editorOrigin || url.username || url.password) throw new Error('Unexpected export origin')
        const save = lease.pending.then(async () => {
          lookup(key)
          await lease.source.check(signal)
          const response = await fetch(url, { redirect: 'error', signal })
          if (!response.ok || !response.body) throw new Error('Word export unavailable')
          const bytes = await bounded(Readable.from(response.body), config.maxFileBytes, signal)
          if (lease.presentation) {
            const saved = inspectPresentation(bytes, config.maxFileBytes)
            checkPresentationSave(lease.presentation, saved)
          } else if (lease.workbook) {
            const saved = inspectWorkbook(bytes, config.maxFileBytes)
            if (saved.charts < lease.workbook.charts || saved.sheets < lease.workbook.sheets) throw new Error('Missing workbook sheet or chart')
          } else checkPackage(bytes)
          const digest = createHash('sha256').update(bytes).digest('hex')
          lookup(key)
          await lease.source.publish(bytes, digest, signal)
          if (lease.workbook || lease.presentation) lease.savedDigest = digest
        })
        lease.pending = save.catch(() => {})
        await save
        if (data.status === 2) lease.closed = true
      } else if (data.status !== 1 && data.status !== 4) throw new Error('Editor reported failed save')
      if (data.status === 4) leases.delete(key)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 0 }))
    } catch {
      // Callback failures keep the engine's recovery path open. The source is read-only on this route.
      res.writeHead(req.method === 'POST' ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 1 }))
    }
  } }))
  ctx.effect(() => ctx.documentEdit.registerWord({
    maxFileBytes: config.maxFileBytes,
    maxRangeCells: config.maxRangeCells,
    maxSlideElements: config.maxSlideElements,
    latestSlideExport(key) {
      const lease = lookup(key)
      if (!lease.presentation || lease.source.previewOnly || !lease.savedDigest) return null
      return deliveryOrigin + route + '/' + key + '/' + lease.token + '/' + lease.savedDigest
    },
    latestWorkbookExport(key) {
      const lease = lookup(key)
      if (!lease.workbook || !lease.savedDigest) return null
      return deliveryOrigin + route + '/' + key + '/' + lease.token + '/' + lease.savedDigest
    },
    async open(source, signal): Promise<WordLaunch> {
      const bytes = await source.read(signal)
      let workbook: WorkbookInventory | undefined
      let presentation: SlideInventory | undefined
      if (source.fileType === 'pptx') {
        try { presentation = inspectPresentation(bytes, config.maxFileBytes) } catch (cause) {
          const failure = new Error('Unsupported presentation', { cause })
          failure.name = 'UnsupportedPresentationError'
          throw failure
        }
      } else if (source.fileType === 'xlsx') {
        try { workbook = inspectWorkbook(bytes, config.maxFileBytes) }
        catch (cause) {
          const failure = new Error('Unsupported workbook for editing', { cause })
          failure.name = 'UnsupportedWorkbookError'
          throw failure
        }
      } else checkPackage(bytes)
      for (const [id, lease] of leases) if (lease.expiresAt <= Date.now()) leases.delete(id)
      if (leases.size >= config.maxOpenFiles) {
        const closed = Array.from(leases).find(([, value]) => value.closed)
        if (closed) leases.delete(closed[0])
      }
      if (leases.size >= config.maxOpenFiles) throw new Error('Word working-copy limit reached')
      const key = randomUUID() as WordCopyId
      const lease: Lease = {
        source, ...(presentation ? { presentation } : {}), ...(workbook ? { workbook } : {}),
        token: randomUUID(), expiresAt: Date.now() + config.leaseMs,
        pending: Promise.resolve(), delivered: false, closed: false,
      }
      const base = deliveryOrigin + route + '/' + key + '/' + lease.token
      const settings = {
        documentType: presentation ? 'slide' : workbook ? 'cell' : 'word',
        document: { fileType: source.fileType ?? 'docx', key, title: source.title, url: base + '/source', permissions: { edit: true, download: !workbook && !presentation, ...(source.previewOnly ? { print: false } : {}) } },
        editorConfig: { mode: 'edit', callbackUrl: base + '/callback', ...(workbook || presentation ? { customization: { forcesave: true } } : {}) },
      }
      const token = await new SignJWT(settings).setProtectedHeader({ alg: 'HS256' }).setExpirationTime(Math.ceil(lease.expiresAt / 1000)).sign(signingKey)
      signal.throwIfAborted()
      lifetime.signal.throwIfAborted()
      if (leases.size >= config.maxOpenFiles) throw new Error('Word working-copy limit reached')
      leases.set(key, lease)
      return {
        key, version: source.version, editorOrigin,
        ...(presentation ? { slideLimits: { elements: config.maxSlideElements, bytes: config.maxFileBytes } } : {}),
        ...(workbook ? { maxRangeCells: config.maxRangeCells } : {}), requestTimeoutMs: config.requestTimeoutMs,
        expiresAt: lease.expiresAt, configJson: JSON.stringify({ ...settings, token }),
      }
    },
    abandon(owner, key) {
      const lease = leases.get(key)
      if (lease?.source.owner === owner && (!lease.delivered || lease.source.previewOnly)) leases.delete(key)
      return Promise.resolve()
    },
    async check(owner, key, signal) {
      const lease = lookup(key)
      if (lease.source.owner !== owner) throw new Error('Unknown Word working copy')
      await lease.source.check(signal)
      return lease.source
    },
  }))
}
