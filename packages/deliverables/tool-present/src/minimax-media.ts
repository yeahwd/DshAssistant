/** MiniMax media requests and bounded, credential-free downloads. */
import { setTimeout as delay } from 'node:timers/promises'

const api = 'https://api.minimaxi.com'

/** Image, speech, video submission or public MP4 import. */
export type MediaKind = 'image' | 'audio' | 'video' | 'download'

/** Limits and cancellation shared across all stages of one operation. */
export interface MediaOptions {
  signal: AbortSignal
  maxBytes: number
}

/** Validated file bytes and workspace suffix. */
export interface MediaFile {
  bytes: Buffer
  extension: string
}

/**
 * Read a field from a decoded provider response.
 * @param value - Parsed JSON.
 * @param key - Requested field.
 * @returns The field if present.
 */
export function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined
}

async function readLimited(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty media response')
  const parts: Uint8Array[] = []
  let count = 0
  try {
    if (!response.ok) throw new Error('Media service HTTP ' + String(response.status))
    if (Number(response.headers.get('content-length')) > limit) throw new Error('Media response exceeds the configured byte limit')
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return Buffer.concat(parts, count)
      count += chunk.value.byteLength
      if (count > limit) throw new Error('Media response exceeds the configured byte limit')
      parts.push(chunk.value)
    }
  } finally { await reader.cancel() }
}

async function request(path: string, key: string, options: MediaOptions, body?: object, large = false): Promise<unknown> {
  const response = await fetch(api + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: options.signal,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  const raw = await readLimited(response, large ? 2 * options.maxBytes + 65536 : 65536)
  const json: unknown = JSON.parse(raw.toString('utf8'))
  const code = field(field(json, 'base_resp'), 'status_code')
  if (code !== 0) throw new Error('MiniMax media request failed (provider code ' + (typeof code === 'number' ? String(code) : 'missing') + ')')
  return json
}

/**
 * Check the expected file container before publication.
 * @param kind - Expected format.
 * @param bytes - Downloaded or decoded bytes.
 * @param max - Maximum file length.
 * @returns Recognized container and bytes.
 */
export function inspectMedia(kind: MediaKind, bytes: Buffer, max: number): MediaFile {
  if (!bytes.length || bytes.length > max) throw new Error('Invalid media length')
  let extension: string | undefined
  if (kind === 'image') {
    if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && bytes.includes(Buffer.from('IHDR')) && bytes.includes(Buffer.from('IEND'))) extension = 'png'
    if (bytes.length >= 12 && bytes[0] === 255 && bytes[1] === 216 && bytes.includes(Buffer.from([255, 218])) && bytes.readUInt16BE(bytes.length - 2) === 0xffd9) extension = 'jpg'
  } else if (kind === 'audio') {
    let start = 0
    if (bytes.toString('ascii', 0, 3) === 'ID3' && bytes.length >= 10) start = 10 + bytes.subarray(6, 10).reduce((size, octet) => size * 128 + (octet & 127), 0)
    if (bytes[start] === 255 && ((bytes[start + 1] ?? 0) & 0xe0) === 0xe0) extension = 'mp3'
  } else {
    const boxes = new Set<string>()
    let offset = 0
    while (offset + 8 <= bytes.length) {
      const length = bytes.readUInt32BE(offset) || bytes.length - offset
      if (length < 8 || length > bytes.length - offset) break
      if (length > 8) boxes.add(bytes.toString('ascii', offset + 4, offset + 8))
      offset += length
    }
    if (offset === bytes.length && ['ftyp', 'moov', 'mdat'].every(box => boxes.has(box))) extension = 'mp4'
  }
  if (!extension) throw new Error('Unrecognized or incomplete media format')
  return { bytes, extension }
}

/**
 * Read a bounded MP4 from a configured origin without forwarding credentials.
 * @param source - HTTPS URL.
 * @param origins - Trusted exact origins.
 * @param options - Download limits.
 * @returns MP4 bytes.
 */
export async function downloadVideo(source: string, origins: readonly string[], options: MediaOptions): Promise<MediaFile> {
  const url = new URL(source)
  if (url.protocol !== 'https:' || url.username || url.password || !origins.includes(url.origin)) throw new Error('Video origin is not enabled')
  const response = await fetch(url, { signal: options.signal, redirect: 'error', credentials: 'omit' })
  return inspectMedia('video', await readLimited(response, options.maxBytes), options.maxBytes)
}

/**
 * Generate one image or one narration after caller approval.
 * @param kind - Image or narration.
 * @param prompt - Creative brief or text to speak.
 * @param model - Configured model.
 * @param key - Account credential.
 * @param options - Request limits.
 * @returns Image or MP3 bytes.
 */
export async function generateFile(kind: 'image' | 'audio', prompt: string, model: string, key: string, options: MediaOptions): Promise<MediaFile> {
  const image = kind === 'image'
  const result = await request(image ? '/v1/image_generation' : '/v1/t2a_v2', key, options, image
    ? { model, prompt, n: 1, response_format: 'base64' }
    : { model, text: prompt, stream: false, output_format: 'hex', voice_setting: { voice_id: 'male-qn-qingse' }, audio_setting: { format: 'mp3' } }, true)
  const data = field(result, 'data')
  const status = field(data, 'status')
  if (!image && status !== undefined && status !== 2) throw new Error('MiniMax narration is incomplete')
  const values = field(data, 'image_base64')
  const encoded: unknown = image ? Array.isArray(values) && values[0] : field(data, 'audio')
  if (typeof encoded !== 'string' || !encoded || (image ? /[^A-Za-z0-9+/=]/.test(encoded) : encoded.length % 2 !== 0 || /[^a-f0-9]/i.test(encoded))) throw new Error('Invalid encoded media')
  return inspectMedia(kind, Buffer.from(encoded, image ? 'base64' : 'hex'), options.maxBytes)
}

/**
 * Submit a six-second video without waiting for the render.
 * @param prompt - Video brief.
 * @param model - Configured video model.
 * @param key - Account credential.
 * @param options - Request limits.
 * @returns Accepted provider job id for later retrieval.
 */
export async function submitVideo(prompt: string, model: string, key: string, options: MediaOptions): Promise<string> {
  const result = await request('/v1/video_generation', key, options, { model, prompt, duration: 6, resolution: '768P' })
  const job = field(result, 'task_id')
  if (typeof job !== 'string' || !job) throw new Error('MiniMax did not return a video job id')
  return job
}

/**
 * Wait for an existing render and retrieve its output.
 * @param job - Previously accepted job.
 * @param key - Provider credential.
 * @param origins - Allowed provider CDN origins.
 * @param interval - Poll interval in milliseconds.
 * @param options - Request limits.
 * @returns Completed MP4.
 */
export async function collectVideo(
  job: string, key: string, origins: readonly string[], interval: number, options: MediaOptions,
): Promise<MediaFile> {
  for (;;) {
    const state = await request('/v1/query/video_generation?task_id=' + encodeURIComponent(job), key, options)
    const status = field(state, 'status')
    if (status === 'Success') {
      const id = field(state, 'file_id')
      if (typeof id !== 'string' || !id) throw new Error('Missing video file id')
      const file = await request('/v1/files/retrieve?file_id=' + encodeURIComponent(id), key, options)
      const url = field(field(file, 'file'), 'download_url')
      if (typeof url !== 'string') throw new Error('Missing video download URL')
      return downloadVideo(url, origins, options)
    }
    if (!['Preparing', 'Queueing', 'Processing'].includes(String(status))) throw new Error('MiniMax video job failed or has an unrecognized status')
    await delay(interval, undefined, { signal: options.signal })
  }
}
