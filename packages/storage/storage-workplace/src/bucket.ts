/** Private path-style S3 operations using the maintained SigV4 signer. */
import { Sha256 } from '@smithy/core/checksum'
import { HttpRequest } from '@smithy/core/transport'
import { SignatureV4 } from '@smithy/signature-v4'
import { z } from 'zod'
import { catalogSettings } from './catalog/archive.ts'
import { hostingSettings } from './publication/host.ts'
import type { Bucket } from './objects.ts'

/** Operator settings are read only from the dedicated private settings file. */
export const settingsSchema = z.object({
  retentionSweepMs: z.int().positive().max(2147483647).default(3600000),
  publication: hostingSettings.optional(),
  catalog: catalogSettings.optional(),
  collaboration: z.object({
    maxTextBytes: z.int().positive().max(16_777_216),
    maxLines: z.int().positive().max(8192),
    pollMs: z.int().positive().max(2147483647),
  }).strict().optional(),
  endpoint: z.url(), bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/u),
  region: z.string().min(1), accessKeyId: z.string().min(1), secretAccessKey: z.string().min(1),
  port: z.int().min(0).max(65535), maxUploadBytes: z.int().positive().max(2147483647),
  pageSize: z.int().positive(), maxConcurrent: z.int().positive(),
  linkTtlMs: z.int().positive().max(2147483647), timeoutMs: z.int().positive().max(2147483647),
}).strict()

/** Create a bucket client confined to one operator-selected endpoint.
 * @param settings Validated connection, limits and private credentials.
 * @returns Private object operations.
 */
export function openBucket(settings: z.infer<typeof settingsSchema>): Bucket & { check(): Promise<void> } {
  const endpoint = new URL(settings.endpoint)
  if (endpoint.pathname !== '/' || endpoint.hash || endpoint.search || endpoint.username || endpoint.password ||
    (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1'))) {
    throw new Error('Object endpoint requires an HTTPS origin or IPv4 loopback HTTP origin')
  }
  const signer = new SignatureV4({ credentials: settings, region: settings.region, service: 's3', sha256: Sha256 })
  async function request(method: string, key: string, bytes?: Buffer) {
    const url = new URL('/' + settings.bucket + (key ? '/' + key : ''), endpoint)
    const signed = await signer.sign(new HttpRequest({ protocol: url.protocol, hostname: url.hostname, method, path: url.pathname,
      headers: { host: url.host }, body: bytes }))
    const response = await fetch(url, { method, headers: signed.headers, ...(bytes ? { body: new Uint8Array(bytes) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(settings.timeoutMs) })
    if (!response.ok && !(method === 'HEAD' && key && response.status === 404)) {
      await response.body?.cancel()
      throw new Error('Private object storage returned ' + String(response.status) + ' for ' + method)
    }
    return response
  }
  return {
    async has(key) {
      const response = await request('HEAD', key)
      await response.body?.cancel()
      return response.ok
    },
    async check() { const response = await request('HEAD', ''); await response.body?.cancel() },
    async put(key, bytes) { const response = await request('PUT', key, bytes); await response.body?.cancel() },
    async remove(key) { const response = await request('DELETE', key); await response.body?.cancel() },
    async get(key, size) {
      const response = await request('GET', key)
      const reader = response.body?.getReader()
      if (!reader) throw new Error('Missing private object body')
      const parts: Uint8Array[] = []
      let length = 0
      try {
        for (;;) {
          const part = await reader.read()
          if (part.done) break
          length += part.value.length
          if (length > size) throw new Error('Private object exceeds its recorded size')
          parts.push(part.value)
        }
      } finally { await reader.cancel() }
      return Buffer.concat(parts, length)
    },
  }
}
