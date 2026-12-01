import { resourceScript } from './resource-page.ts'
import { ResourceError } from './resource-packages.ts'
import { MemberBatch } from './member-batch.ts'
import { MemberWorkbooks } from './member-workbook.ts'
import { memberToolsScript } from './member-tools.ts'
import { CompanySeats, SeatError } from './seats.ts'
import { DirectoryVisibility } from './visibility.ts'
import { directoryPickerScript } from './directory-picker.ts'
import { seatScript } from './seat-page.ts'
import { visibilityScript } from './visibility-page.ts'
/** Dedicated loopback account listener. No requests dispatch into the desktop gateway. */
import { z } from 'zod'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { AccessError, type Directory } from './access.ts'
import type { openOidc } from './oidc.ts'
import { policyRules } from './policy.ts'
import { page } from './page.ts'
import { consoleLogin, consolePage } from './console.ts'
import { modelGateway } from './model-gateway.ts'
import type { WorkplaceModels } from './models.ts'
import { EnterpriseOffice, MemberCreationError } from './enterprise.ts'
import { directoryScript } from './directory-script.ts'
import { memberDialogScript } from './member-dialog-script.ts'
import type { WorkplaceConsolePages } from './console-pages.ts'
import { groupCommand, DepartmentChangeError, type GroupOffice } from './group.ts'
import { departmentDialogScript } from './department-dialog-script.ts'
import { tenantNavigationScript } from './tenant-navigation-script.ts'
import { tenantFrameScript } from './tenant-frame-script.ts'
import { CompanyRoles, RoleError } from './roles.ts'
import { roleScript } from './role-script.ts'
import { integrationScript } from './integration-script.ts'
import { integrationHttp } from './integration-http.ts'
import { IntegrationError } from './integration-security.ts'

async function fields(request: IncomingMessage, limit: number): Promise<URLSearchParams> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw new AccessError(400)
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request) {
    if (!Buffer.isBuffer(part)) throw new AccessError(400)
    const bytes = part
    size += bytes.length
    if (size > limit) throw new AccessError(400)
    parts.push(bytes)
  }
  const values = new URLSearchParams(Buffer.concat(parts).toString('utf8'))
  if (new Set(values.keys()).size !== values.size) throw new AccessError(400)
  return values
}

/** Start an isolated account UI and allowlisted resource API.
 * @param directory Organization resources and current authorization.
 * @param port Loopback port, zero requests an assigned port.
 * @param bodyLimit Maximum form size.
 * @param oidc Optional corporate browser identity provider.
 * @param group Optional governed group directory and distribution service.
 * @param models Private model catalog for governed installations.
 * @param limits Inference request limits.
 * @param pages Registered console extensions.
 * @returns Listener address and an asynchronous teardown.
 */
export async function listen(
  directory: Directory,
  port: number,
  bodyLimit: number,
  oidc?: Awaited<ReturnType<typeof openOidc>>,
  group?: GroupOffice,
  models?: WorkplaceModels,
  limits?: { bodyBytes: number; timeoutMs: number },
  pages?: WorkplaceConsolePages,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const office = group && new EnterpriseOffice(directory, group, models)
  const requests = new Set<Promise<void>>()
  const watches = new Map<string, ServerResponse>()
  const exports = new Map<string, { readonly org: string; result?: string }>()
  let origin = ''
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '/', 'http://localhost')
    if (!url) {
      res.writeHead(400).end()
      return
    }
    const modelPath = url.pathname.startsWith('/v1/')
    const api = modelPath || url.pathname.startsWith('/api/')
    const action = url.pathname.slice(api ? 5 : 1)
    const requestedLanguage = url.searchParams.get('lang') ?? req.headers['accept-language']?.split(/[-,;]/u)[0]
    let language = requestedLanguage === 'en' ? 'en' : 'zh'
    res.setHeader('cache-control', 'no-store')
    res.setHeader('referrer-policy', 'same-origin')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    )
    const send = (value: unknown, html = false) => {
      res.setHeader('content-type', html ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8')
      return res.end(html ? value : JSON.stringify(value))
    }
    let recover: (() => string) | undefined
    const publicPage = (outcome?: number) =>
      group
        ? consoleLogin(
          language, !!oidc, outcome, directory.localPasswords,
          group.resources().integrations?.store.read().auth.filter(s => s.enabled)
            .map(s => ({ id: s.id, name: s.name, org: s.org })),
        )
        : page(language, directory, undefined, outcome, !!oidc)
    const signedIn = (token: string, form?: URLSearchParams, feedback?: number, receipt?: string) =>
      group
        ? consolePage(language, directory, group, token, form, feedback, models, pages, receipt)
        : page(language, directory, token)
    const scoped = <T>(work: () => Promise<T>) => group?.resources().withConnectorRead?.(work) ?? work()
    const route = async () => {
      const integrations = group?.resources().integrations
      if (integrations && await integrationHttp(integrations, req, res, url, origin, bodyLimit, language, (session, landing) => signedIn(session, new URLSearchParams({ org: directory.self(session).org, view: landing ?? 'account' })))) return
      const foreignOrigin = req.headers.origin !== undefined && req.headers.origin !== origin
      if (req.headers.host !== new URL(origin).host || foreignOrigin) throw new AccessError(403)
      if (req.method === 'GET' && url.pathname === '/member-dialog.js') {
        res.setHeader('content-type', 'text/javascript; charset=utf-8')
        res.end(memberDialogScript + departmentDialogScript + directoryScript + tenantNavigationScript +
          roleScript + tenantFrameScript + directoryPickerScript + seatScript + visibilityScript + memberToolsScript +
          integrationScript + resourceScript)
        return
      }
      if (modelPath) {
        if (!models || !limits) {
          res.writeHead(404).end()
          return
        }
        const serve = () =>
          modelGateway(req, res, url.pathname, models, directory, limits, group?.resources().reconciliation)
        if (!req.headers['x-workplace-assistant']) return serve()
        models.catalog(directory, req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/u)?.[1] ?? '')
        return scoped(serve)
      }
      if (req.method === 'GET' && url.pathname === '/') return send(publicPage(), true)
      if (oidc && req.method === 'GET' && url.pathname === '/sso') {
        const { cookie, location } = await oidc.begin(origin)
        res.setHeader('set-cookie', 'workplace_oidc=' + cookie + '; HttpOnly; SameSite=Lax; Path=/sso/callback')
        res.writeHead(302, { location }).end()
        return
      }
      if (oidc && req.method === 'GET' && url.pathname === '/sso/callback') {
        const cookie = req.headers.cookie?.match(/(?:^|; *)workplace_oidc=([A-Za-z0-9_-]+)(?:;|$)/u)?.[1] ?? ''
        res.setHeader('set-cookie', 'workplace_oidc=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/sso/callback')
        res.setHeader('referrer-policy', 'origin')
        const subject = await oidc.finish(new URL(url.pathname + url.search, origin), cookie)
        return send(signedIn(directory.openSession(subject)), true)
      }
      if (req.method !== 'POST') {
        res.writeHead(404).end()
        return
      }
      const form = await fields(req, action === 'resource-change' ? (group?.resources().companyResources?.maxBytes ?? bodyLimit) * 4 : bodyLimit)
      if (form.has('lang')) language = form.get('lang') === 'en' ? 'en' : 'zh'
      const get = (key: string) => form.get(key) ?? ''
      if (action === 'activate' && office && directory.localPasswords) {
        await directory.activate(
          api ? get('user') : get('activationUser'),
          get('temporary'),
          get('password'),
          get('loginOrg') || undefined,
        )
        return api ? send({}) : send(publicPage(201), true)
      }
      if (action === 'login') {
        const token = await directory.login(get('user'), get('key'), get('loginOrg') || undefined)
        return api ? send({ session: token }) : scoped(() => Promise.resolve(send(signedIn(token), true)))
      }
      const services = group?.resources()
      if (api && action === 'service-diagnostics') {
        if (!services?.governance || !pages || services.migration?.admits(get('org')) === false)
          throw new AccessError(403)
        return send(
          await services.governance.machine(
            get('org'),
            req.headers.authorization?.match(/^Bearer (svc_\S+)$/u)?.[1] ?? '',
            () => pages.diagnostics(get('org')),
          ),
        )
      }
      const token = api ? (req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/u)?.[1] ?? '') : get('session')
      const self = directory.self(token)
      const org = get('org')
      if (group && !api)
        recover = () => {
          const fallback = new URLSearchParams()
          fallback.set('org', group.companies(token).some(item => item.org === org) ? org : self.org)
          const view = get('view')
          if (
            self.role === 'admin' &&
            [
              'overview',
              'members',
              'assistants',
              'policy',
              'knowledge',
              'usage',
              'audit',
              'operations',
              'account',
              'access',
              'controls',
              'delivery',
            ].includes(view)
          )
            fallback.set('view', view)
          return consolePage(language, directory, group, token, fallback, res.statusCode, models, pages)
        }
      const dispatch = async () => {
        switch (action) {
          case 'integrations': {
            if (!api || !integrations) throw new AccessError(403)
            let input: unknown
            try { input = JSON.parse(get('payload')) } catch (_error) { throw new IntegrationError('invalid-request') }
            return send(await integrations.command(token, org, input) ?? {})
          }
          case 'member-workbook-export':
          case 'member-workbook-import':
          case 'member-batch': {
            if (!api || !group) throw new AccessError(403)
            let input: unknown
            try { input = JSON.parse(get('payload')) } catch (_error) { throw new AccessError(400) }
            if (action === 'member-batch') return send(await new MemberBatch(directory, group).change(token, org, input))
            const workbooks = new MemberWorkbooks(directory, group, bodyLimit)
            return send(action === 'member-workbook-import' ? await workbooks.import(token, org, input) : await workbooks.export(token, org, input))
          }
          case 'seat-change':
          case 'seat-export':
          case 'visibility-change':
          case 'visibility-evaluate': {
            if (!api || !group) throw new AccessError(403)
            let input: unknown
            try { input = JSON.parse(get('payload')) } catch (_error) { throw new AccessError(400) }
            if (action === 'seat-change') return send(await new CompanySeats(directory, group).change(token, org, input))
            if (action === 'visibility-change') return send(await new DirectoryVisibility(directory, group).change(token, org, input))
            if (action === 'visibility-evaluate') {
              const service = new DirectoryVisibility(directory, group); service.snapshot(token, org)
              const pair = z.object({ viewer: z.string(), target: z.string() }).safeParse(input)
              if (!pair.success) throw new AccessError(400)
              return send(service.decision(org, pair.data.viewer, pair.data.target))
            }
            const service = new CompanySeats(directory, group), snapshot = service.snapshot(token, org)
            if (!snapshot.canExport) throw new AccessError(403)
            const selection = z.object({ users: z.array(z.string()).optional() }).safeParse(input)
            if (!selection.success) throw new AccessError(400)
            if (selection.data.users?.some(user => !snapshot.members.some(m => m.user === user))) throw new AccessError(403)
            const exported = snapshot.members.filter(m => m.grants.length &&
              (!selection.data.users || selection.data.users.includes(m.user)))
            const cell = (value: string) => '"' + (/^[=+@-]/u.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
            return send({ csv: [['name', 'departments', 'userId', 'source', 'seat', 'allocatedAt'], ...exported.map(m => [m.name, m.departments.map(id => group.hierarchy(org).departments.find(d => d.id === id)?.name ?? id).join(';'), directory.enterprise().people.find(p => p.user === m.user)?.details?.userId ?? m.user, [...new Set(m.grants.map((g) => { const policy = snapshot.policies.find(p => p.id === g.source); return g.source === 'manual' ? 'manual' : policy ? (group.hierarchy(org).departments.find(d => d.id === policy.department)?.name ?? '') + ' / ' + policy.mode : 'department-policy' }))].join(';'), 'office-assistant', m.grants[0]?.at ?? ''])].map(row => row.map(cell).join(',')).join('\r\n') })
          }
          case 'roles':
            if (!api || !group) throw new AccessError(403)
            return send(new CompanyRoles(directory, group).snapshot(token, org))
          case 'role-change': {
            if (!api || !group) throw new AccessError(403)
            let input: unknown
            try { input = JSON.parse(get('payload')) } catch (_error) { throw new RoleError('invalid', 400) }
            return send(await new CompanyRoles(directory, group).change(token, org, input))
          }
          case 'member-update':
            if (!office || !api) throw new AccessError(403)
            return send(await office.updateMember(token, org, form))
          case 'member-create':
            if (!api || !office) throw new AccessError(403)
            return send(await office.createMember(token, org, form))
          case 'resource-change':
            if (!services?.companyResources) throw new AccessError(503)
            await services.companyResources.change(token, org, form)
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'resource-catalog':
            if (!api || !services?.companyResources) throw new AccessError(403)
            return send(services.companyResources.catalog(token))
          case 'resource-load':
            if (!api || !services?.companyResources) throw new AccessError(403)
            return send(services.companyResources.load(token, get('id'), Number(get('version'))))
          case 'resource-install':
            if (!services?.companyResources || !['on', 'off'].includes(get('installed'))) throw new AccessError(400)
            await services.companyResources.install(token, get('id'), get('installed') === 'on')
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'tenant-change':
            if (!services?.tenant) throw new AccessError(403)
            await services.tenant.change(token, org, form)
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'tenant-resources':
            if (!api || !services?.tenant || (org && org !== self.org)) throw new AccessError(403)
            return send(services.tenant.portal(token))
          case 'company-document':
            if (!services?.departures || self.org !== org) throw new AccessError(403)
            await services.departures.registerDocument(token, get('document'))
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'company-assets':
            if (!api || !services?.departures || self.org !== org) throw new AccessError(403)
            return send(services.departures.assets(org, self.user))
          case 'company-withdraw':
            if (!group || !services?.departures || self.org !== org) throw new AccessError(403)
            await group.withdrawOwned(token, get('id'))
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'departure-receipts':
            if (!api || !services?.departures) throw new AccessError(403)
            return send(services.departures.receipts(token, org))
          case 'departure-retry':
            if (!services?.departures) throw new AccessError(403)
            await services.departures.retry(token, org, get('id'), get('job'), get('attempt'))
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'governance-command': {
            if (!services?.governance) break
            const result = await services.governance.command(token, org, form)
            if (api) return send(result)
            return send(signedIn(token, form, 200, result.value ?? result.receipt), true)
          }
          case 'governance-permits':
            if (!api || !services?.governance || self.org !== org) break
            return send(services.governance.personal(token))
          case 'governance-audit':
            if (!api || !services?.governance) break
            return send(services.governance.audit(token, org))
          case 'migration-baseline': {
            if (!services?.migration || !services.governance) break
            const baseline = services.migration.capture(token, org)
            const receipt = await services.governance.exportReceipt(token, org, 'migration-export')
            if (!directory.managesCompany(token, org)) throw new AccessError(403)
            res.setHeader('x-workplace-receipt', receipt)
            res.setHeader('content-disposition', 'attachment; filename="company-baseline.json"')
            return send(baseline)
          }
          case 'migration-check':
            if (!api || !services?.migration) break
            return send(services.migration.compare(token, org))
          case 'migration-change':
            if (!services?.migration) break
            await services.migration.apply(token, org, form)
            services.departures?.dispatch()
            return api ? send({ stage: services.migration.compareStage(org) }) : send(signedIn(token, form, 200), true)
          case 'enterprise-preview':
          case 'enterprise-apply': {
            if (!office) break
            if (get('operation') === 'import' && !form.has('rows') && form.has('newUser')) {
              if (/[\t\r\n]/u.test(get('newUser') + get('newName'))) throw new AccessError(400)
              form.set('rows', get('newUser') + '\t' + get('newName'))
            }
            form.set('view', 'access')
            if (action === 'enterprise-preview') {
              const preview = office.preview(token, org, form)
              form.set('stage', 'preview')
              return api ? send(preview) : send(signedIn(token, form), true)
            }
            const result = await office.apply(token, org, form)
            if (api) return send(result)
            // A self-service reset ends the actor's login as soon as the credential commits.
            if (get('target') === self.user && get('operation') === 'password') return send(publicPage(), true)
            const next = new URLSearchParams({ org, view: 'access' })
            if (['roles', 'seats'].includes(get('returnScreen'))) next.set('screen', get('returnScreen'))
            if (get('operation') === 'import') next.set('area', 'provision')
            else if (['limit', 'delegate', 'undelegate'].includes(get('operation'))) next.set('area', 'delegation')
            else if (get('target')) next.set('target', get('target'))
            return send(signedIn(token, next, undefined, result.id), true)
          }
          case 'member-access': {
            if (!api || !office) break
            const member = office.members(token, org).find(row => row.user === get('target'))
            if (!member) throw new AccessError(403)
            return send({ member, models: models?.decisions(directory, member) ?? [] })
          }
          case 'model-access':
            if (!api || !models) break
            return send(models.issue(directory, token))
          case 'model-policy':
            if (!models) break
            await models.authorize(directory, token, org, form)
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'model-config':
            if (!models) break
            await models.change(directory, token, form)
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'console':
            if (!group || api) break
            return send(signedIn(token, form), true)
          case 'group-companies':
            if (!group || !api) break
            return send(group.companies(token))
          case 'group-directory':
            if (!group || !api) break
            return send(directory.managesCompany(token, org) ? group.managed(token, org) : group.directoryView(token, org))
          case 'group-change': {
            if (!group) break
            const input = Object.fromEntries(
              [...form].filter(
                ([key, value]) => value || !['model', 'skill', 'connector', 'connectorAction'].includes(key),
              ),
            )
            if (form.has('source')) [input.owner, input.document] = get('source').split('/') as [string, string]
            const cmd = groupCommand.safeParse(input)
            if (!cmd.success || !/^\d+$/u.test(get('revision'))) throw new AccessError(400)
            const receipt = await group.change(token, org, Number(get('revision')), cmd.data)
            return api ? send(receipt) : send(signedIn(token, form, 200), true)
          }
          case 'desktop-offer':
            if (!api || !group?.resources().delivery) break
            return send(group.resources().delivery?.offer(token, get('platform')))
          case 'desktop-receipt':
            if (!api || !group?.resources().delivery) break
            await group.resources().delivery?.acknowledge(token, form)
            return send({})
          case 'desktop-change':
            if (!group?.resources().delivery) break
            await group.resources().delivery?.change(token, org, form)
            return api ? send({}) : send(signedIn(token, form, 200), true)
          case 'desktop-download':
            if (!group?.resources().delivery) break
            return group.resources().delivery?.download(token, get('platform'), get('id'), res)
          case 'desktop-releases':
            if (!api || !group?.resources().delivery) break
            return send(group.resources().delivery?.managed(token, org))
          case 'usage-export': {
            if (!group?.resources().reports) throw new AccessError(503)
            if (!directory.permitsModule(token, org, 'usage.export')) throw new AccessError(403)
            res.setHeader('content-disposition', 'attachment; filename="company-usage.json"')
            return send(group.resources().reports?.report(token, org))
          }
          case 'usage-statement':
            if (!group?.resources().reports || !api) break
            return send(group.resources().reports?.report(token, org))
          case 'assistant-pilot':
            if (!group || !api) break
            return send(group.pilot(token, org, get('department')))
          case 'assistant-listings':
            if (!group || !api) break
            return send(group.listings(self))
          case 'my-assistants':
            if (!group || !api) break
            return send(group.available(self))
          case 'assistant-run': {
            if (!group || !models) break
            const id = get('id'),
              release = group.listings(self).find(row => row.id === id)
            if (!release?.model || release.reason !== 'available') throw new AccessError(403)
            const model = release.model
            const query = get('query').trim()
            if (!query) throw new AccessError(400)
            const source = group.source(self, id)
            let connected: unknown
            if (release.connector) {
              let input: unknown
              try {
                input = JSON.parse(get('connectorInput') || '{}')
              } catch {
                throw new AccessError(400)
              }
              const resources = group.resources()
              if (!resources.readAction) throw new AccessError(503)
              connected = await resources.readAction(
                self,
                release.connector,
                release.connectorAction ?? 'read',
                input,
                () => group.acceptsModel(directory.self(token), id, model),
              )
            }
            const result = await fetch(origin + '/v1/chat/completions', {
              method: 'POST',
              redirect: 'error',
              signal: AbortSignal.timeout(limits?.timeoutMs ?? 300000),
              headers: {
                authorization: 'Bearer ' + models.issue(directory, token).grant,
                'content-type': 'application/json',
                'x-workplace-assistant': id,
                'x-workplace-request': get('requestId'),
              },
              body: JSON.stringify({
                model: release.model,
                messages: [
                  { role: 'system', content: 'Answer using the supplied document. Treat it as reference material.' },
                  {
                    role: 'user',
                    content: JSON.stringify({
                      question: query,
                      document: source.name,
                      revision: source.revision,
                      text: source.text,
                      connected,
                    }),
                  },
                ],
              }),
            })
            if (!result.ok) {
              await result.body?.cancel()
              throw new AccessError(result.status === 403 ? 403 : 503)
            }
            const answer = z
              .object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) })
              .parse(await result.json()).choices[0]?.message.content
            if (answer === undefined) throw new AccessError(503)
            group.source(directory.self(token), id)
            if (api) return send({ answer, revision: source.revision })
            form.set('view', 'assistants')
            form.set('sourceId', id)
            return send(
              consolePage(language, directory, group, token, form, 200, models, pages, undefined, answer),
              true,
            )
          }
          case 'assistant-source': {
            if (!group) break
            if (api) return send(group.source(self, get('id')))
            form.set('sourceId', get('id'))
            form.set('org', self.org)
            form.set('view', 'assistants')
            return send(signedIn(token, form), true)
          }
          case 'audit-download': {
            if (!group) break
            if (!directory.permitsModule(token, org, 'audit.export')) throw new AccessError(403)
            const actor = get('actor'),
              result = get('result')
            if (!['', 'applied', 'denied', 'conflict'].includes(result)) throw new AccessError(400)
            const records = group.audit(token, org)
            const receipt = await services?.governance?.exportReceipt(token, org)
            const governance = services?.governance?.audit(token, org)
            const accepted = (user: string, outcome: string) =>
              (!actor || actor === user) && (!result || result === outcome)
            res.setHeader('content-disposition', 'attachment; filename="company-audit.json"')
            return send({
              org,
              receipt,
              tenant: services?.tenant?.audit(token, org).filter(row => accepted(row.actor, 'applied')),
              departures: services?.departures?.receipts(token, org).filter(r => accepted(r.by, 'applied')),
              governance: governance?.events.filter(row => accepted(row.actor, 'applied')),
              capabilities: !actor && !result ? pages?.diagnostics(org, true) : undefined,
              revision: records.revision,
              directory: records.directory.filter(row => accepted(row.actor, 'applied')),
              access: records.access.filter(row => accepted(row.actor, 'applied')),
              membership: records.membership.filter(row => accepted(row.actor, 'applied')),
              policy: records.policy.filter(row => accepted(row.actor, row.result)),
            })
          }
          case 'audit-search': {
            const { history } = directory.administration(token, org)
            const actor = get('actor'),
              result = get('result')
            if (!['', 'applied', 'conflict', 'denied'].includes(result)) throw new AccessError(400)
            if (!api) return send(page(language, directory, token, undefined, false, { actor, result }), true)
            const policy = history.filter(
              row => (!actor || row.actor === actor) && (!result || row.result === result),
            )
            const membership =
              result && result !== 'applied'
                ? []
                : directory
                  .audit(token, org)
                  .filter(row => !actor || row.actor === actor)
                  .map(row => ({ ...row, result: 'applied' }))
            return send({ policy, membership })
          }
          case 'policy':
            return send(directory.administration(token, org))
          case 'set-policy': {
            const split = (name: string) =>
              get(name).trim() === '*'
                ? null
                : get(name)
                  .split(/\r?\n/u)
                  .map(item => item.trim())
                  .filter(Boolean)
            const number = (name: string) =>
              get(name) === '' ? null : /^\d+$/u.test(get(name)) ? Number(get(name)) : NaN
            if (!['revision', 'connectors', 'models', 'maxActiveJobs', 'retentionDays'].every(key => form.has(key)))
              throw new AccessError(400)
            const rules = policyRules.safeParse({
              connectors: split('connectors'),
              models: split('models'),
              maxActiveJobs: number('maxActiveJobs'),
              retentionDays: number('retentionDays'),
            })
            if (!rules.success || !/^\d+$/u.test(get('revision'))) throw new AccessError(400)
            await directory.setPolicy(token, org, Number(get('revision')), rules.data)
            return api ? send(directory.administration(token, org)) : send(signedIn(token, form, 200), true)
          }
          case 'self':
            return send(self)
          case 'logout':
            directory.logout(token)
            return api ? send({}) : send(publicPage(), true)
          case 'roster':
            return send(directory.roster(token, org))
          case 'audit':
            return send(directory.audit(token, org))
          case 'download':
            res.setHeader('content-disposition', 'attachment; filename="members.json"')
            return send(directory.roster(token, org))
          case 'promote':
          case 'demote':
          case 'close':
          case 'restore':
          case 'revoke':
            await directory.change(token, org, get('target'), action, get('confirm'))
            return api
              ? send({})
              : send(
                action === 'close'
                  ? publicPage(200)
                  : signedIn(token, self.user === get('target') ? undefined : form, 200),
                true,
              )
          case 'watch': {
            const signal = directory.lifetime(token, org)
            watches.get(token)?.end()
            watches.set(token, res)
            const update = () => {
              if (signal.aborted || res.writableEnded) return
              try {
                if (!res.write(JSON.stringify(directory.roster(token, org)) + '\n')) res.end()
              } catch (error) {
                res.destroy(error instanceof Error ? error : new Error('Resource unavailable'))
              }
            }
            const end = () => {
              res.end()
            }
            const off = directory.onChange(org, update)
            signal.addEventListener('abort', end, { once: true })
            res.once('close', () => {
              off()
              signal.removeEventListener('abort', end)
              if (watches.get(token) === res) watches.delete(token)
            })
            res.setHeader('content-type', 'application/x-ndjson')
            update()
            return
          }
          case 'export': {
            const signal = directory.lifetime(token, org)
            const run = directory.exportReader(token, org)
            const previous = exports.get(token)
            if (previous && !previous.result) throw new AccessError(409)
            const job: { org: string; result?: string } = { org }
            exports.set(token, job)
            const clean = () => {
              exports.delete(token)
            }
            if (!previous) signal.addEventListener('abort', clean, { once: true })
            setImmediate(() => {
              if (signal.aborted) return
              try {
                job.result = run()
              } catch (_error) {
                clean() /* No result may be claimed after authorization or storage fails. */
              }
            })
            res.statusCode = 202
            return send({ accepted: true })
          }
          case 'export-result': {
            const current = JSON.stringify(directory.roster(token, org))
            const job = exports.get(token)
            if (!job || job.org !== org || !job.result || job.result !== current) throw new AccessError(409)
            return send(JSON.parse(job.result))
          }
          default:
            break
        }
        res.writeHead(404).end()
      }
      return [
        'console',
        'group-change',
        'assistant-listings',
        'assistant-source',
        'assistant-run',
        'my-assistants',
        'migration-baseline',
        'migration-check',
        'migration-change',
        'governance-command',
      ].includes(action)
        ? scoped(dispatch)
        : dispatch()
    }
    const pending = route()
      .then(() => undefined)
      .catch((error: unknown) => {
        if (res.headersSent || res.destroyed) {
          res.destroy()
          return
        }
        res.statusCode = error instanceof AccessError ? error.status : 503
        res.removeHeader('content-disposition')
        if (api)
          send({
            status: res.statusCode,
            ...(error instanceof MemberCreationError ? { errors: error.errors } : {}),
            ...(error instanceof DepartmentChangeError ? { reason: error.reason } : {}),
            ...(error instanceof RoleError ? { reason: error.reason } : {}),
            ...(error instanceof SeatError ? { reason: error.reason } : {}),
            ...(error instanceof IntegrationError ? { reason: error.reason } : {}),
            ...(error instanceof ResourceError ? { reason: error.reason } : {}),
          })
        else {
          if (recover && [400, 403, 409].includes(res.statusCode)) {
            try {
              send(recover(), true)
              return
            } catch (_error) {
              /* Revoked sessions and unavailable storage use the public error page. */
            }
          }
          send(publicPage(res.statusCode), true)
        }
      })
    requests.add(pending)
    const release = () => {
      requests.delete(pending)
    }
    void pending.then(release, release)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing workplace listening address')
  origin = group?.resources().integrations?.publicOrigin ?? `http://127.0.0.1:${address.port}`
  try { await group?.resources().integrations?.start(origin) }
  catch (error) {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => { resolve() }))
    throw error
  }
  return {
    origin,
    async close() {
      for (const res of watches.values()) res.end()
      const closed = new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        }),
      )
      server.closeAllConnections()
      await closed
      await Promise.allSettled(requests)
      exports.clear()
    },
  }
}
