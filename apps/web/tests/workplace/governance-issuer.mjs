/** An independent OpenID Provider with password-protected disposable users and a single test client. */
import { once } from 'node:events'
import { createServer } from 'node:http'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export async function issuer(entry) {
  const { default: Provider } = await import(pathToFileURL(entry).href)
  const users = new Map(['ada', 'sam', 'lee'].map(user => [user, randomBytes(24).toString('hex')]))
  let provider
  const server = createServer((req, res) => {
    if (req.url !== '/test-login') return provider.callback()(req, res)
    async function interaction() {
      const details = await provider.interactionDetails(req, res)
      if (details.prompt.name === 'consent') {
        const grant = new provider.Grant({ accountId: details.session.accountId, clientId: details.params.client_id })
        grant.addOIDCScope('openid')
        return provider.interactionFinished(req, res, { consent: { grantId: await grant.save() } }, { mergeWithLastSubmission: true })
      }
      if (req.method === 'GET') {
        return res.setHeader('content-type', 'text/html').end('<form method="post"><input name="login"><input type="password" name="password"><button>Sign in</button></form>')
      }
      let body = ''
      for await (const chunk of req) body += chunk
      const fields = new URLSearchParams(body), login = fields.get('login')
      if (!users.has(login) || users.get(login) !== fields.get('password')) return res.writeHead(401).end()
      return provider.interactionFinished(req, res, { login: { accountId: login } }, { mergeWithLastSubmission: false })
    }
    void interaction().catch(() => res.writeHead(500).end())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const jwk = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' })
  provider = new Provider(origin, {
    jwks: { keys: [{ ...jwk, use: 'sig', alg: 'RS256' }] }, cookies: { keys: [randomBytes(32).toString('hex')] },
    features: { devInteractions: { enabled: false } }, interactions: { url: () => '/test-login' },
    findAccount: async (_ctx, sub) => users.has(sub) ? { accountId: sub, claims: async () => ({ sub }) } : undefined,
  })
  return { origin, users,
    register: redirect => provider.Client.adapter.upsert('workplace', {
      client_id: 'workplace', token_endpoint_auth_method: 'none', redirect_uris: [redirect], response_types: ['code'], grant_types: ['authorization_code'],
    }),
    async close() { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed },
  }
}
