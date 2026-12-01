/** Directory reader providers; snapshots never mutate the private enterprise directory. */
import { z } from 'zod'
import { Client } from 'ldapts'
import type { DirectorySource } from './integration-state.ts'
import { IntegrationError, integrationEndpoint, integrationFetch, type IntegrationLimits } from './integration-security.ts'

const externalId = z.union([z.string().min(1).max(2048), z.number()]).transform(String)
const department = z.object({ id: externalId, name: z.string().min(1).max(128), parent: externalId.optional() })
const member = z.object({ id: externalId, departments: z.array(externalId), attributes: z.record(z.string(), z.unknown()) })
/** Bridge responses explicitly identify whether all authorized rows were returned. */
export const directorySnapshot = z
  .object({
    complete: z.boolean(),
    departments: z.array(department),
    members: z.array(member),
    cursor: z.string().max(8192).optional(),
  })
  .strict()
/** Verified external directory rows available for reconciliation. */
export type DirectorySnapshot = z.infer<typeof directorySnapshot>
/** Effect-owned reader contributed by one directory service provider. */
export interface DirectoryReader {
  /** Read authorized data without changing local members.
   * @param source Validated source settings.
   * @param secret Decrypted server-side credential.
   * @param mode Full or nondestructive incremental reconciliation.
   * @param signal Owner cancellation signal.
   * @returns Complete scope or explicit incremental result.
   */
  read(source: DirectorySource, secret: string, mode: 'full' | 'incremental', signal: AbortSignal): Promise<DirectorySnapshot>
}
/** Per-installation providers disappear immediately when their registration is disposed. */
export class DirectoryReaders {
  private readonly readers = new Map<DirectorySource['provider'], DirectoryReader>()
  /** Register one provider while its Cordis owner is active.
   * @param id Source provider discriminator.
   * @param reader Provider implementation.
   * @returns Disposer for this exact registration.
   */
  register(id: DirectorySource['provider'], reader: DirectoryReader): () => void {
    if (this.readers.has(id)) throw new Error('Duplicate directory reader')
    this.readers.set(id, reader)
    return () => {
      if (this.readers.get(id) === reader) this.readers.delete(id)
    }
  }
  /** Resolve a configured reader or fail before synchronization.
   * @param id Source provider discriminator.
   * @returns Currently registered provider.
   */
  get(id: DirectorySource['provider']): DirectoryReader {
    const reader = this.readers.get(id)
    if (!reader) throw new IntegrationError('provider-unavailable', 503)
    return reader
  }
  /** List currently supported directory providers.
   * @returns Provider discriminators.
   */
  list(): DirectorySource['provider'][] {
    return [...this.readers.keys()]
  }
}

const object = z.record(z.string(), z.unknown())
const list = z.array(object)
function string(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
}
function normalized(row: Record<string, unknown>, fields: Record<string, string>): Record<string, unknown> {
  return { ...row, ...Object.fromEntries(Object.entries(fields).map(([target, key]) => [target, string(row[key])])) }
}
function check(snapshot: DirectorySnapshot, limits: IntegrationLimits): DirectorySnapshot {
  if (snapshot.members.length + snapshot.departments.length > limits.maxRows) throw new IntegrationError('row-limit', 503)
  if (
    new Set(snapshot.members.map(m => m.id)).size !== snapshot.members.length ||
    new Set(snapshot.departments.map(d => d.id)).size !== snapshot.departments.length
  )
    throw new IntegrationError('duplicate-external-id', 503)
  return directorySnapshot.parse(snapshot)
}
function json(limits: IntegrationLimits, signal: AbortSignal) {
  return async (url: string, init?: RequestInit): Promise<Record<string, unknown>> => {
    const result = object.safeParse(JSON.parse(await integrationFetch(url, limits, { ...init, signal })))
    if (!result.success) throw new IntegrationError('invalid-response', 503)
    if (
      (result.data.code !== undefined && result.data.code !== 0) ||
      (result.data.errcode !== undefined && result.data.errcode !== 0)
    )
      throw new IntegrationError('upstream-denied', 503)
    return result.data
  }
}
function post(body: Record<string, unknown>): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

/** Native directory readers share bounded transport and return canonical records.
 * @param limits Deployment network destinations and response limits.
 * @returns Reader registrations for the supported platform APIs and the private bridge.
 */
export function builtInDirectoryReaders(limits: IntegrationLimits): [DirectorySource['provider'], DirectoryReader][] {
  const bridge: DirectoryReader = {
    async read(source, secret, mode, signal) {
      const url = integrationEndpoint(source.endpoint, limits)
      url.searchParams.set('mode', mode)
      if (mode === 'incremental' && source.cursor) url.searchParams.set('cursor', source.cursor)
      const data = await json(limits, signal)(url.href, { headers: { authorization: 'Bearer ' + secret } })
      return check(directorySnapshot.parse(data), limits)
    },
  }
  const ldap: DirectoryReader = {
    async read(source, secret, _mode, signal) {
      const url = new URL(source.endpoint)
      const origin = url.protocol + '//' + url.host
      if (
        !['ldaps:', 'ldap:'].includes(url.protocol) ||
        (url.protocol === 'ldap:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) ||
        !limits.allowedOrigins.includes(origin)
      )
        throw new IntegrationError('endpoint-not-allowed', 403)
      const client = new Client({
        url: source.endpoint,
        timeout: limits.timeoutMs,
        connectTimeout: limits.timeoutMs,
        strictDN: true,
      })
      const abort = () => {
        void client.unbind().catch(() => undefined)
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        signal.throwIfAborted()
        await client.bind(source.clientId, secret)
        const depts = await client.search(source.baseDN, {
          scope: 'sub',
          filter: source.departmentFilter,
          paged: true,
          sizeLimit: limits.maxRows,
        })
        const users = await client.search(source.baseDN, {
          scope: 'sub',
          filter: source.filter,
          paged: true,
          sizeLimit: limits.maxRows,
        })
        signal.throwIfAborted()
        const departments = depts.searchEntries
          .map(row => ({ id: row.dn, name: string(row.ou) || string(row.name), parent: row.dn.slice(row.dn.indexOf(',') + 1) }))
          .map(row => ({ ...row, parent: depts.searchEntries.some(d => d.dn === row.parent) ? row.parent : undefined }))
        const members = users.searchEntries.map(row => ({
          id: string(row.entryUUID) || (Buffer.isBuffer(row.objectGUID) ? row.objectGUID.toString('hex') : '') || row.dn,
          departments: departments
            .filter(d => row.dn.endsWith(',' + d.id))
            .sort((a, b) => b.id.length - a.id.length)
            .slice(0, 1)
            .map(d => d.id),
          attributes: normalized(row, {
            id: 'uid',
            username: source.provider === 'ad' ? 'sAMAccountName' : 'uid',
            name: 'cn',
            email: 'mail',
            phone: 'telephoneNumber',
          }),
        }))
        return check({ complete: true, departments, members }, limits)
      } finally {
        signal.removeEventListener('abort', abort)
        await client.unbind()
      }
    },
  }
  const feishu: DirectoryReader = {
    async read(source, secret, _mode, signal) {
      const request = json(limits, signal),
        base = integrationEndpoint(source.endpoint, limits).origin
      const auth = await request(
        base + '/open-apis/auth/v3/tenant_access_token/internal',
        post({ app_id: source.clientId, app_secret: secret }),
      )
      const token = z.string().min(1).parse(auth.tenant_access_token),
        headers = { authorization: 'Bearer ' + token }
      async function pages(path: string): Promise<Record<string, unknown>[]> {
        const result: Record<string, unknown>[] = [],
          seen = new Set<string>()
        let page = ''
        do {
          const url = new URL(base + path)
          url.searchParams.set('page_size', '50')
          if (page) url.searchParams.set('page_token', page)
          const data = object.parse((await request(url.href, { headers })).data)
          result.push(...list.parse(data.items ?? []))
          if (result.length > limits.maxRows) throw new IntegrationError('row-limit', 503)
          page = data.has_more === true ? z.string().min(1).parse(data.page_token) : ''
          if (page && seen.has(page)) throw new IntegrationError('repeated-page', 503)
          seen.add(page)
        } while (page)
        return result
      }
      const rows = await pages(
        '/open-apis/contact/v3/departments?parent_department_id=0&fetch_child=true&department_id_type=department_id',
      )
      const departments = rows.map(row => ({
        id: string(row.department_id),
        name: string(row.name),
        ...(string(row.parent_department_id) !== '0' ? { parent: string(row.parent_department_id) } : {}),
      }))
      const members = new Map<string, DirectorySnapshot['members'][number]>()
      for (const dept of ['0', ...departments.map(d => d.id)]) {
        for (const row of await pages(
          '/open-apis/contact/v3/users/find_by_department?department_id_type=department_id&user_id_type=user_id&department_id=' +
            encodeURIComponent(dept),
        )) {
          const id = string(row.user_id),
            existing = members.get(id)
          const owned = z
            .array(externalId)
            .parse(row.department_ids ?? [])
            .filter(d => departments.some(item => item.id === d))
          members.set(id, {
            id,
            departments: [...new Set([...(existing?.departments ?? []), ...owned])],
            attributes: normalized(row, { id: 'user_id', username: 'user_id', name: 'name', email: 'email', phone: 'mobile' }),
          })
          if (members.size + departments.length > limits.maxRows) throw new IntegrationError('row-limit', 503)
        }
      }
      return check({ complete: true, departments, members: [...members.values()] }, limits)
    },
  }
  const wecom: DirectoryReader = {
    async read(source, secret, _mode, signal) {
      const request = json(limits, signal),
        base = integrationEndpoint(source.endpoint, limits).origin
      const authUrl = new URL('/cgi-bin/gettoken', base)
      authUrl.searchParams.set('corpid', source.clientId)
      authUrl.searchParams.set('corpsecret', secret)
      const token = z
        .string()
        .min(1)
        .parse((await request(authUrl.href)).access_token)
      const url = new URL('/cgi-bin/department/list', base)
      url.searchParams.set('access_token', token)
      const departments = list
        .parse((await request(url.href)).department)
        .map(row => ({
          id: string(row.id),
          name: string(row.name),
          ...(string(row.parentid) !== '0' ? { parent: string(row.parentid) } : {}),
        }))
      const members = new Map<string, DirectorySnapshot['members'][number]>()
      for (const dept of departments) {
        const endpoint = new URL('/cgi-bin/user/list', base)
        endpoint.searchParams.set('access_token', token)
        endpoint.searchParams.set('department_id', dept.id)
        endpoint.searchParams.set('fetch_child', '0')
        for (const row of list.parse((await request(endpoint.href)).userlist)) {
          const id = string(row.userid)
          members.set(id, {
            id,
            departments: z.array(externalId).parse(row.department),
            attributes: normalized(row, { id: 'userid', username: 'userid', name: 'name', email: 'email', phone: 'mobile' }),
          })
          if (members.size + departments.length > limits.maxRows) throw new IntegrationError('row-limit', 503)
        }
      }
      return check({ complete: true, departments, members: [...members.values()] }, limits)
    },
  }
  const dingtalk: DirectoryReader = {
    async read(source, secret, _mode, signal) {
      const request = json(limits, signal),
        base = integrationEndpoint(source.endpoint, limits).origin
      const url = new URL('/gettoken', base)
      url.searchParams.set('appkey', source.clientId)
      url.searchParams.set('appsecret', secret)
      const token = z
        .string()
        .min(1)
        .parse((await request(url.href)).access_token)
      const departments: DirectorySnapshot['departments'] = [],
        members = new Map<string, DirectorySnapshot['members'][number]>(),
        queue = ['1'],
        visited = new Set<string>()
      for (let index = 0; index < queue.length; index++) {
        const current = queue[index]
        if (!current) throw new IntegrationError('directory-cycle', 503)
        if (visited.has(current)) throw new IntegrationError('directory-cycle', 503)
        visited.add(current)
        const children = await request(
          base + '/topapi/v2/department/listsub?access_token=' + encodeURIComponent(token),
          post({ dept_id: Number(current) }),
        )
        for (const row of list.parse(children.result)) {
          const id = string(row.dept_id)
          departments.push({ id, name: string(row.name), ...(current !== '1' ? { parent: current } : {}) })
          queue.push(id)
        }
        let cursor = 0
        const cursors = new Set<number>()
        do {
          const response = object.parse(
            (
              await request(
                base + '/topapi/v2/user/list?access_token=' + encodeURIComponent(token),
                post({ dept_id: Number(current), cursor, size: 100 }),
              )
            ).result,
          )
          for (const row of list.parse(response.list)) {
            const id = string(row.userid)
            members.set(id, {
              id,
              departments: z
                .array(externalId)
                .parse(row.dept_id_list ?? [])
                .filter(d => d !== '1'),
              attributes: normalized(row, { id: 'userid', username: 'userid', name: 'name', email: 'email', phone: 'mobile' }),
            })
          }
          if (members.size + departments.length > limits.maxRows) throw new IntegrationError('row-limit', 503)
          if (response.has_more !== true) break
          cursor = z.number().parse(response.next_cursor)
          if (cursors.has(cursor)) throw new IntegrationError('repeated-page', 503)
          cursors.add(cursor)
        } while (true)
      }
      return check({ complete: true, departments, members: [...members.values()] }, limits)
    },
  }
  const entra: DirectoryReader = {
    async read(source, secret, _mode, signal) {
      const request = json(limits, signal),
        base = integrationEndpoint(source.endpoint, limits).origin
      const token = z
        .string()
        .min(1)
        .parse(
          (
            await request(source.tokenEndpoint, {
              method: 'POST',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({
                client_id: source.clientId,
                client_secret: secret,
                grant_type: 'client_credentials',
                scope: base + '/.default',
              }),
            })
          ).access_token,
        )
      let next =
        base + '/v1.0/users?$select=id,displayName,userPrincipalName,mail,mobilePhone,department,jobTitle,employeeId&$top=999'
      const seen = new Set<string>(),
        members: DirectorySnapshot['members'] = [],
        departments = new Map<string, DirectorySnapshot['departments'][number]>()
      while (next) {
        if (new URL(next).origin !== base || seen.has(next)) throw new IntegrationError('invalid-page', 503)
        seen.add(next)
        const response = await request(next, { headers: { authorization: 'Bearer ' + token } })
        for (const row of list.parse(response.value)) {
          const dept = string(row.department)
          if (dept) departments.set(dept, { id: dept, name: dept })
          members.push({
            id: string(row.id),
            departments: dept ? [dept] : [],
            attributes: normalized(row, {
              id: 'id',
              name: 'displayName',
              username: 'userPrincipalName',
              email: 'mail',
              phone: 'mobilePhone',
              position: 'jobTitle',
              employeeNumber: 'employeeId',
            }),
          })
        }
        if (members.length + departments.size > limits.maxRows) throw new IntegrationError('row-limit', 503)
        next = string(response['@odata.nextLink'])
      }
      return check({ complete: true, departments: [...departments.values()], members }, limits)
    },
  }
  return [
    ['bridge', bridge],
    ['ldap', ldap],
    ['ad', ldap],
    ['feishu', feishu],
    ['wecom', wecom],
    ['wecom-private', wecom],
    ['dingtalk', dingtalk],
    ['entra', entra],
  ]
}
