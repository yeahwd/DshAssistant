/** Authenticated local Host requests for native shell preferences. */
import { randomUUID } from 'node:crypto'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param hostUrl Local Host URL. @param cookie Host credential. @param send HTTP transport. @returns The Host RPC client. */
export function desktopRpc(hostUrl: string, cookie: string, send: (input: string, init?: RequestInit) => Promise<Response> = fetch) {
  const origin = new URL(hostUrl).origin
  const invoke = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const rpcId = randomUUID()
    const method = `${request.namespace}/${request.method}`
    const response = await send(new URL(`/api/${method}`, origin).href, {
      method: 'POST', redirect: 'error', ...(signal === undefined ? {} : { signal }),
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: request.args } }),
    })
    if (!response.ok) throw new Error('desktop welcome: Web request failed')
    const envelope: unknown = await response.json()
    if (!record(envelope) || envelope.type !== 'server-response' || envelope.rpcId !== rpcId
      || !record(envelope.result) || envelope.result.ok !== true) {
      throw new Error('desktop welcome: Web RPC failed')
    }
    return envelope.result.value
  }
  return invoke
}

/** @param namespaces Settings directory. @returns The saved language. */
export const localePreference = (namespaces: unknown[]): string | null => {
  const locale: unknown = namespaces.find((item: unknown) => record(item) && item.ns === 'locale')
  if (!record(locale) || !record(locale.value)
    || (locale.value.preference !== undefined && typeof locale.value.preference !== 'string')) {
    throw new Error('desktop welcome: invalid locale preference')
  }
  return locale.value.preference ?? null
}

/** @param invoke Authenticated local Host RPC. @returns The saved language. */
export async function readDesktopLanguage(invoke: ReturnType<typeof desktopRpc>): Promise<string | null> {
  const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
  if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
  return localePreference(settings.namespaces)
}
