/** Public identity callbacks and OAuth routes are isolated from administrator form dispatch. */
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { AccessError } from './access.ts'
import type { WorkplaceIntegrations } from './integrations.ts'
import { IntegrationError } from './integration-security.ts'
import { integrationEn, integrationZh } from './integration-copy.ts'
import { directoryApiGuide } from './integration-api-guide.ts'
import { escape as e } from './page.ts'

async function body(request: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk) || (size += chunk.length) > limit) throw new IntegrationError('invalid-request')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
async function form(request: IncomingMessage, limit: number): Promise<URLSearchParams> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded')
    throw new IntegrationError('invalid-request')
  const data = new URLSearchParams(await body(request, limit))
  if (new Set(data.keys()).size !== data.size) throw new IntegrationError('invalid-request')
  return data
}
function shell(language: string, title: string, content: string): string {
  return (
    '<!doctype html><html lang="' +
    language +
    '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    e(title) +
    '</title><style>body{margin:0;background:#f3f4f8;font:14px system-ui;color:#20242b}main{max-width:760px;margin:10vh auto;padding:32px;background:white;border-radius:12px}h1{font-size:22px}label{display:block;margin:18px 0}input{display:block;box-sizing:border-box;width:100%;margin-top:8px;padding:10px;border:1px solid #d9dce3;border-radius:5px}button{padding:10px 24px;margin:8px;border:1px solid #d9dce3;border-radius:5px;background:white}button.primary{background:#111;color:white}p{line-height:1.6;color:#646b75}code{overflow-wrap:anywhere}</style><main><h1>' +
    e(title) +
    '</h1>' +
    content +
    '</main></html>'
  )
}
function cookie(request: IncomingMessage): string {
  return request.headers.cookie?.match(/(?:^|; *)workplace_identity=([A-Za-z0-9_-]+)(?:;|$)/u)?.[1] ?? ''
}
function setCookie(response: ServerResponse, value: string, origin: string, saml = false): void {
  response.setHeader(
    'set-cookie',
    'workplace_identity=' +
      value +
      '; HttpOnly; Path=/identity; SameSite=' +
      (saml && origin.startsWith('https:') ? 'None' : 'Lax') +
      (origin.startsWith('https:') ? '; Secure' : '') +
      (!value ? '; Max-Age=0' : ''),
  )
}

/** Route only identity and open-platform paths; callbacks require their own one-time browser challenges.
 * @param services Integration owners.
 * @param request Incoming request.
 * @param response Response owned by the private listener.
 * @param url Parsed request URL.
 * @param origin Configured private origin.
 * @param limit Request body limit.
 * @param language Interface locale.
 * @param signedIn Render an already authenticated private console session.
 * @returns Whether this request belongs to the integration router.
 */
export async function integrationHttp(
  services: WorkplaceIntegrations,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  origin: string,
  limit: number,
  language: string,
  signedIn: (session: string, landing?: string) => string,
): Promise<boolean> {
  if (!url.pathname.startsWith('/identity/') && !url.pathname.startsWith('/open/')) return false
  const copy = language === 'en' ? integrationEn : integrationZh
  const send = (value: unknown, html = false) => {
    response.setHeader('content-type', html ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8')
    response.end(html ? String(value) : JSON.stringify(value))
  }
  const redirect = (location: string) => {
    response.writeHead(303, { location })
    response.end()
  }
  const requestId = randomUUID()
  try {
    if (request.headers.host !== new URL(origin).host) throw new IntegrationError('invalid-origin', 403)
    if (url.pathname === '/open/docs' && request.method === 'GET') {
      send(shell(language, copy.apiDocs, directoryApiGuide(language)), true)
      return true
    }
    const crossOrigin = request.headers.origin && request.headers.origin !== origin
    if (crossOrigin && !url.pathname.startsWith('/identity/callback/') && !url.pathname.startsWith('/open/oidc/'))
      throw new IntegrationError('invalid-origin', 403)
    if (url.pathname.startsWith('/open/')) {
      const mounted: IncomingMessage & { baseUrl?: string } = request
      mounted.baseUrl = '/open/oidc'
    }
    if (
      request.method === 'GET' &&
      (url.pathname.startsWith('/identity/start/') || url.pathname.startsWith('/identity/workbench/'))
    ) {
      const bench = url.pathname.startsWith('/identity/workbench/'),
        id = url.pathname.split('/')[3] ?? ''
      const pending = await services.identity.begin(id, origin, bench)
      setCookie(response, pending.cookie, origin, pending.saml)
      redirect(pending.location)
      return true
    }
    if (url.pathname.startsWith('/identity/password/') && request.method === 'GET') {
      const id = url.pathname.split('/')[3] ?? '',
        state = services.identity.passwordState(id, cookie(request))
      send(
        shell(
          language,
          copy.loginTitle,
          '<form method="post" action="/identity/callback/' +
            e(id) +
            '"><input type="hidden" name="state" value="' +
            e(state) +
            '"><label>' +
            e(copy.username) +
            '<input name="username" autocomplete="username" required></label><label>' +
            e(copy.password) +
            '<input name="password" type="password" autocomplete="current-password" required></label><button class="primary">' +
            e(copy.login) +
            '</button></form>',
        ),
        true,
      )
      return true
    }
    if (url.pathname.startsWith('/identity/callback/') && ['GET', 'POST'].includes(request.method ?? '')) {
      const id = url.pathname.split('/')[3] ?? '',
        params = request.method === 'POST' ? await form(request, limit) : url.searchParams
      setCookie(response, '', origin)
      const result = await services.identity.finish(id, cookie(request), params)
      send(signedIn(result.session, result.landing), true)
      return true
    }
    if (url.pathname.startsWith('/open/interaction/')) {
      const provider = services.applications.server(),
        { details, app } = await services.applications.interaction(request, response)
      if (url.pathname !== '/open/interaction/' + details.uid) throw new IntegrationError('invalid-interaction', 401)
      if (request.method === 'GET') {
        const content =
          details.prompt.name === 'login'
            ? '<label>' +
              e(copy.username) +
              '<input name="user" autocomplete="username" required></label><label>' +
              e(copy.password) +
              '<input name="password" type="password" autocomplete="current-password" required></label><button class="primary" name="decision" value="login">' +
              e(copy.login) +
              '</button>'
            : '<p>' +
              e(copy.consentHint) +
              '</p><p><code>' +
              e(z.string().parse(details.params.scope)) +
              '</code></p><button class="primary" name="decision" value="approve">' +
              e(copy.approve) +
              '</button>'
        send(
          shell(
            language,
            app.name + ' · ' + (details.prompt.name === 'login' ? copy.login : copy.consent),
            '<form method="post"><input type="hidden" name="csrf" value="' +
              e(details.uid) +
              '">' +
              content +
              '<button name="decision" value="deny" formnovalidate>' +
              e(copy.deny) +
              '</button></form>',
          ),
          true,
        )
        return true
      }
      if (request.method !== 'POST') throw new IntegrationError('invalid-request')
      const data = await form(request, limit)
      if (data.get('csrf') !== details.uid) throw new IntegrationError('invalid-interaction', 401)
      if (data.get('decision') === 'deny') {
        await provider.interactionFinished(
          request,
          response,
          { error: 'access_denied' },
          { mergeWithLastSubmission: false },
        )
        return true
      }
      if (details.prompt.name === 'login' && data.get('decision') === 'login') {
        const token = await services.store.directory.login(data.get('user') ?? '', data.get('password') ?? '', app.org)
        try {
          const user = services.store.directory.self(token).user
          if (!services.applications.visible(app, user)) throw new IntegrationError('application-not-visible', 403)
          await provider.interactionFinished(
            request,
            response,
            { login: { accountId: user } },
            { mergeWithLastSubmission: false },
          )
        } finally {
          services.store.directory.logout(token)
        }
        return true
      }
      if (details.prompt.name !== 'consent' || data.get('decision') !== 'approve' || !details.session?.accountId)
        throw new IntegrationError('invalid-interaction', 401)
      const grant = details.grantId
        ? await provider.Grant.find(details.grantId)
        : new provider.Grant({
          accountId: details.session.accountId,
          clientId: app.id,
        })
      if (!grant) throw new IntegrationError('authorization-expired', 401)
      const scopes = z.array(z.string()).parse(details.prompt.details.missingOIDCScope ?? [])
      grant.addOIDCScope(scopes.join(' '))
      const grantId = await grant.save()
      await provider.interactionFinished(request, response, { consent: { grantId } }, { mergeWithLastSubmission: true })
      return true
    }
    if (url.pathname.startsWith('/open/oidc/')) {
      const original = request.url
      request.url = url.pathname.slice('/open/oidc'.length) + url.search
      try {
        await new Promise<void>((resolve, reject) => {
          const finish = () => {
            response.off('close', finish)
            response.off('finish', finish)
            response.off('error', reject)
            resolve()
          }
          response.once('finish', finish)
          response.once('close', finish)
          response.once('error', reject)
          void services.applications.server().callback()(request, response).catch(reject)
        })
      } finally {
        request.url = original
      }
      return true
    }
    if (url.pathname.startsWith('/open/directory/') && request.method === 'POST') {
      if (request.headers['content-type']?.split(';')[0] !== 'application/json')
        throw new IntegrationError('invalid-request')
      const payload: unknown = JSON.parse(await body(request, limit))
      const token = request.headers.authorization?.match(/^Bearer (\S+)$/u)?.[1] ?? ''
      const data = await services.api.execute(token, url.pathname.slice('/open/directory/'.length), payload)
      send({ code: 0, message: 'ok', requestId, data })
      return true
    }
    response.statusCode = 404
    send({ code: 404, message: 'not_found', requestId })
    return true
  } catch (error) {
    if (response.headersSent) {
      response.destroy()
      return true
    }
    response.statusCode =
      error instanceof AccessError
        ? error.status
        : error instanceof z.ZodError || error instanceof SyntaxError
          ? 400
          : 503
    send({
      code: response.statusCode,
      message: error instanceof IntegrationError ? error.reason : 'request_failed',
      requestId,
    })
    return true
  }
}
