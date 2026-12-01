/** Browser sign-in through a single configured OpenID Provider. */
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import * as oidc from 'openid-client'
import { z } from 'zod'
import { AccessError } from './access.ts'

const settings = z.object({
  issuer: z.url(), clientId: z.string().min(1), clientSecret: z.string().min(1).optional(),
  subjects: z.array(z.object({ sub: z.string().min(1), user: z.string().min(1) }).strict()).min(1),
  loginTimeoutMs: z.int().positive().max(2147483647),
}).strict()

interface BrowserLogin {
  begin(origin: string): Promise<{ cookie: string; location: string }>
  finish(url: URL, cookie: string): Promise<string | undefined>
}

/** Discover and verify the administrator-selected issuer before accepting logins.
 * @param path Absolute private configuration file.
 * @param limit Maximum concurrent pending browser logins.
 * @returns Browser authorization and one-time callback handlers.
 */
export async function openOidc(path: string | undefined, limit: number): Promise<BrowserLogin> {
  if (!path || !isAbsolute(path)) throw new Error('OIDC requires an absolute private settings file')
  const config = settings.parse(JSON.parse(await readFile(path, 'utf8')))
  const subjects = new Map(config.subjects.map(row => [row.sub, row.user]))
  if (subjects.size !== config.subjects.length || new Set(subjects.values()).size !== subjects.size) {
    throw new Error('Duplicate OIDC subject mapping')
  }
  const issuer = new URL(config.issuer), local = issuer.protocol === 'http:' && issuer.hostname === '127.0.0.1'
  const auth = config.clientSecret ? oidc.ClientSecretBasic(config.clientSecret) : oidc.None()
  // oxlint-disable-next-line typescript/no-deprecated -- The OIDC test issuer may use HTTP only on IPv4 loopback.
  const execute = local ? [oidc.allowInsecureRequests] : []
  const client = await oidc.discovery(issuer, config.clientId, config.clientSecret, auth, { execute })
  oidc.enableNonRepudiationChecks(client)
  const pending = new Map<string, { verifier: string; nonce: string; state: string; ends: number }>()
  return {
    async begin(origin: string) {
      for (const [id, row] of pending) if (row.ends <= Date.now()) pending.delete(id)
      if (pending.size >= limit) throw new AccessError(429)
      const verifier = oidc.randomPKCECodeVerifier(), challenge = await oidc.calculatePKCECodeChallenge(verifier)
      const state = oidc.randomState(), nonce = oidc.randomNonce(), cookie = oidc.randomState()
      const location = oidc.buildAuthorizationUrl(client, { scope: 'openid', response_type: 'code', redirect_uri: origin + '/sso/callback',
        state, nonce, code_challenge: challenge, code_challenge_method: 'S256' })
      if (pending.size >= limit) throw new AccessError(429)
      pending.set(cookie, { state, verifier, nonce, ends: Date.now() + config.loginTimeoutMs })
      return { cookie, location: location.href }
    },
    async finish(url: URL, cookie: string) {
      const row = pending.get(cookie)
      pending.delete(cookie)
      if (!row || row.ends <= Date.now()) throw new AccessError(401)
      try {
        const tokens = await oidc.authorizationCodeGrant(client, url, {
          expectedState: row.state, expectedNonce: row.nonce, pkceCodeVerifier: row.verifier,
        })
        return subjects.get(tokens.claims()?.sub ?? '')
      } catch (_error) { throw new AccessError(401) }
    },
  }
}
