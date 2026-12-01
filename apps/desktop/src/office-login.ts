/** Private workplace account requests made exclusively by the Office main process. */
import type { OfficeMember } from '@deepseek-ai/dsh-client-ui-office-home'
import { createHash, randomUUID } from 'node:crypto'
import { readFile,writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Resolve the deployment's identity origin. Only loopback may use cleartext HTTP.
 * @param home Office deployment directory containing workplace.json.
 * @param override Optional administrator-supplied origin.
 * @returns Canonical origin for all account requests.
 */
export async function officeOrigin(home: string, override?: string): Promise<string> {
  let setting: unknown = override
  if (setting === undefined) {
    let content: string
    try { content = await readFile(join(home, 'workplace.json'), 'utf8') }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'http://127.0.0.1:17824'
      throw error
    }
    const config: unknown = JSON.parse(content)
    setting = config && typeof config === 'object' && 'origin' in config ? config.origin : undefined
  }
  const url = typeof setting === 'string' ? URL.parse(setting) : null
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) {
    throw new Error('DSH Office: workplace.json requires an HTTPS origin or loopback HTTP origin')
  }
  return url.origin
}

/** Resolve the persistent installation identifier used in desktop delivery receipts.
 * @param directory Private desktop user data.
 * @returns Random installation identifier.
 */
export async function deliveryDevice(directory:string):Promise<string> {
  const path=join(directory,'office-device-id')
  try { await writeFile(path,randomUUID(),{ mode:0o600,flag:'wx' }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code!=='EEXIST') throw error }
  const device=await readFile(path,'utf8')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(device)) throw new Error('Invalid workplace device identifier')
  return device
}

/** A private session is retained by the main process until logout or application exit. */
export interface OfficeSession {
  readonly member: OfficeMember
  readonly directory: string
  /** @returns The private Host model connection. Older servers have no model gateway. */
  modelAccess(): Promise<{ origin: string; token: string; defaultModel?: string } | undefined>
  /** Report the running package and apply the permitted window setting.
   * @param device Persistent local installation identifier.
   * @param platform Running system and architecture.
   * @param version Running packaged application version.
   * @param apply Set the window zoom and return the observed factor, or release the policy when absent.
   */
  syncDelivery(device:string,platform:string,version:string,apply:(zoom:number|null)=>number|undefined):Promise<void>
  /** @returns Whether the issuing server still recognizes the same active member. */
  active(): Promise<boolean>
  /** @returns After submitting a bounded revocation request to the issuing server. */
  logout(): Promise<void>
}

/** Authenticate against the same directory as the group console and verify the issued session.
 * @param origin Validated deployment origin.
 * @param user Account name.
 * @param password Workplace password or provisioned access key.
 * @param send Main-process HTTP transport.
 * @returns Active account or a display-safe failure code.
 */
export async function officeSignIn(origin: string, user: string, password: string, send: typeof fetch = fetch):
Promise<OfficeSession | 'denied' | 'unavailable'> {
  const post = (action: string, fields: Record<string, string>, token?: string) => send(origin + '/api/' + action, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: token ? { authorization: 'Bearer ' + token } : {}, body: new URLSearchParams(fields),
  })
  const self = async (token: string) => {
    const response = await post('self', {}, token)
    if (!response.ok) throw new Error('Workplace session unavailable')
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object' || !('user' in data) || data.user !== user || !('status' in data) ||
      data.status !== 'active' || !('org' in data) || typeof data.org !== 'string' || !data.org) throw new Error('Invalid workplace membership')
    if (!('role' in data) || (data.role !== 'admin' && data.role !== 'member')) throw new Error('Invalid workplace role')
    return { user, org: data.org, role: data.role } as const
  }
  try {
    const response = await post('login', { user, key: password })
    if (response.status === 401 || response.status === 403) return 'denied'
    if (!response.ok) return 'unavailable'
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || !('session' in body) || typeof body.session !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(body.session)) return 'unavailable'
    const token = body.session
    const logout = async () => { const res = await post('logout', {}, token); if (!res.ok && res.status !== 401 && res.status !== 403) throw new Error('Workplace logout unavailable') }
    let identity: Awaited<ReturnType<typeof self>>
    try { identity = await self(token) } catch { await logout(); return 'unavailable' }
    const { org } = identity
    let company = org
    // Directory-only deployments have no group labels. Membership always carries the organization ID.
    try {
      const response = await post('group-companies', {}, token)
      const companies: unknown = response.ok ? await response.json() : undefined
      const own: unknown = Array.isArray(companies) ? companies.find((row: unknown) =>
        row !== null && typeof row === 'object' && 'org' in row && row.org === org) : undefined
      if (own && typeof own === 'object' && 'name' in own && typeof own.name === 'string' && own.name.trim()) company = own.name
    } catch (_companyUnavailable) { /* The verified organization ID remains the display label. */ }
    let member: OfficeMember = { ...identity, company }
    return { get member() { return member }, directory: createHash('sha256').update(JSON.stringify([origin, org, user])).digest('hex'),
      async modelAccess() {
        const result = await post('model-access', {}, token)
        if (result.status === 404) return undefined
        if (!result.ok) throw new Error('Workplace model authorization unavailable')
        const data: unknown = await result.json()
        if (!data || typeof data !== 'object' || !('grant' in data) || typeof data.grant !== 'string' ||
          !/^[0-9a-f]{64}$/u.test(data.grant) || !('defaultModel' in data) ||
          !(data.defaultModel === null || typeof data.defaultModel === 'string')) throw new Error('Invalid workplace model authorization')
        return { origin, token: data.grant, ...(data.defaultModel ? { defaultModel: data.defaultModel } : {}) }
      },
      async syncDelivery(device,platform,version,apply) {
        const response=await post('desktop-offer',{ platform },token)
        if (response.status===404) { apply(null); return }
        if (!response.ok) throw new Error('Workplace desktop policy unavailable')
        const offer:unknown=await response.json()
        if (offer===null) { apply(null); return }
        if (!offer || typeof offer!=='object' || !('id' in offer) || typeof offer.id!=='string' || !('platform' in offer) ||
          offer.platform!==platform || !('version' in offer) || !('zoom' in offer) || typeof offer.zoom!=='number' ||
          !Number.isFinite(offer.zoom) || offer.zoom<0.8 || offer.zoom>1.5) throw new Error('Invalid workplace desktop policy')
        if (offer.version!==version) { apply(null); return }
        const fields={ device,platform,version,id:offer.id }
        if (!(await post('desktop-receipt',{ ...fields,kind:'installed' },token)).ok) throw new Error('Workplace installation receipt rejected')
        const observed=apply(offer.zoom)
        if (observed!==undefined && Math.abs(observed-offer.zoom)<0.000001 &&
          !(await post('desktop-receipt',{ ...fields,kind:'applied',zoom:String(offer.zoom) },token)).ok) throw new Error('Workplace policy receipt rejected')
      },
      async active() {
        try {
          const current = await self(token)
          if (current.org !== org) return false
          if (member.role !== current.role) member = { ...current, company }
          return true
        } catch { return false }
      }, logout }
  } catch { return 'unavailable' }
}
