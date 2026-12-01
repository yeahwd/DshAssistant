/** Credential sealing, bounded HTTP reads and deterministic field mappings. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, chmod } from 'node:fs/promises'
import type { z } from 'zod'
import { AccessError } from './access.ts'
import { fieldMapping, integrationUrl } from './integration-state.ts'

/** Localized clients consume stable reason codes without upstream bodies or secrets. */
export class IntegrationError extends AccessError {
  constructor(
    readonly reason: string,
    status: 400 | 401 | 403 | 409 | 429 | 503 = 400,
  ) {
    super(status)
  }
}
/** Deployment-owned bounds for network, synchronization and authentication work. */
export interface IntegrationLimits {
  timeoutMs: number
  responseBytes: number
  maxRows: number
  scheduleTickMs: number
  authTtlMs: number
  maxPending: number
  allowedOrigins: readonly string[]
}
/** Installation-specific encryption; losing this key makes saved credentials unusable. */
export class IntegrationVault {
  private constructor(private readonly key: Buffer) {}
  /** Open or create a private key outside exported integration records.
   * @param path Absolute server-owned key file.
   * @returns Credential cipher backed by a 32-byte installation key.
   */
  static async open(path: string): Promise<IntegrationVault> {
    let key: Buffer
    try {
      key = await readFile(path)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      key = randomBytes(32)
      await writeFile(path, key, { flag: 'wx', mode: 0o600 })
    }
    if (key.length !== 32) throw new Error('Invalid workplace integration encryption key')
    await chmod(path, 0o600)
    return new IntegrationVault(key)
  }
  /** Seal a credential with authenticated encryption.
   * @param value Private credential.
   * @returns Versioned encrypted value.
   */
  seal(value: string): string {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return [
      'v1',
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.')
  }
  /** Recover a credential for its server-side consumer.
   * @param value Encrypted record.
   * @returns Plaintext, or a failure if its key or authentication tag differs.
   */
  open(value: string): string {
    const [version, iv, tag, body] = value.split('.')
    if (version !== 'v1' || !iv || !tag || body === undefined) throw new IntegrationError('credential-unavailable', 503)
    const cipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'))
    cipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([cipher.update(Buffer.from(body, 'base64url')), cipher.final()]).toString('utf8')
  }
}
/** Hash stable serialized values for optimistic row reconciliation.
 * @param value Reviewed row or credential.
 * @returns SHA-256 fingerprint.
 */
export function integrationDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
/** Resolve a field path without evaluating JavaScript or traversing object prototypes.
 * @param object Verified protocol attributes.
 * @param mapping Validated field selection and bounded string transformation.
 * @returns Normalized string, empty for absent or nonscalar attributes.
 */
export function mappedField(
  object: Record<string, unknown>,
  mapping: Omit<z.infer<typeof fieldMapping>, 'target'>,
): string {
  let value: unknown = object
  for (const key of mapping.path.split('.')) {
    if (
      ['__proto__', 'prototype', 'constructor'].includes(key) ||
      !value ||
      typeof value !== 'object' ||
      !Object.hasOwn(value, key)
    )
      return ''
    value = Reflect.get(value, key)
  }
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  let result = String(value)
  if (mapping.transform === 'lower') result = result.toLowerCase()
  if (mapping.transform === 'upper') result = result.toUpperCase()
  if (mapping.transform === 'trim') result = result.trim()
  return mapping.prefix + result + mapping.suffix
}
/** Check an endpoint against the deployment's explicit network destinations.
 * @param value Configured endpoint.
 * @param limits Deployment network settings.
 * @returns Parsed, allowlisted URL.
 */
export function integrationEndpoint(value: string, limits: IntegrationLimits): URL {
  if (!integrationUrl.safeParse(value).success) throw new IntegrationError('invalid-endpoint')
  const url = new URL(value)
  if (!limits.allowedOrigins.includes(url.origin)) throw new IntegrationError('endpoint-not-allowed', 403)
  return url
}
/** Fetch bounded protocol data with redirects disabled so credentials cannot move to another origin.
 * @param value Explicitly configured endpoint.
 * @param limits Deployment network settings.
 * @param init Method, headers, body and optional owner cancellation signal.
 * @returns Decoded response text; upstream failures expose no response body.
 */
export async function integrationFetch(
  value: string,
  limits: IntegrationLimits,
  init: RequestInit = {},
): Promise<string> {
  const url = integrationEndpoint(value, limits)
  const signal = AbortSignal.any([AbortSignal.timeout(limits.timeoutMs), ...(init.signal ? [init.signal] : [])])
  const response = await fetch(url, { ...init, signal, redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel()
    throw new IntegrationError('upstream-unavailable', 503)
  }
  const chunks: Uint8Array[] = []
  let size = 0
  if (response.body)
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > limits.responseBytes) throw new IntegrationError('response-too-large', 503)
      chunks.push(chunk)
    }
  return Buffer.concat(chunks).toString('utf8')
}
