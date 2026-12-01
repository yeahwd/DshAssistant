/** Verify the Mini Program's one-time login code against the operator's account bindings. */
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { JobError } from '../jobs.ts'
import type { WorkplaceWorkerSettings } from '../provider.ts'

/** Read the private AppSecret at startup and verify codes only with the WeChat service.
 * @param settings Private AppID, AppSecret file and explicit member bindings.
 * @param timeoutMs Deadline for the code exchange.
 * @returns Verifier scoped to this worker and AppID.
 */
export async function openWechat(
  settings: NonNullable<WorkplaceWorkerSettings['wechat']>, timeoutMs: number,
): Promise<(code: string, actor: { org: string; user: string }) => Promise<void>> {
  const secret = (await readFile(settings.secretFile, 'utf8')).trim()
  if (!/^[A-Za-z0-9]{32}$/u.test(secret)) throw new Error('Invalid WeChat AppSecret file')
  const members = new Map(settings.bindings.map(b => [b.openid, b]))
  return async (code: string, actor: { org: string; user: string }) => {
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
    url.search = new URLSearchParams({ appid: settings.appId, secret, js_code: code, grant_type: 'authorization_code' }).toString()
    let payload: unknown
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error('WeChat code exchange unavailable')
      }
      payload = await response.json()
    } catch (_error) {
      // The request URL contains the AppSecret and one-time code.
      throw new JobError(503, 'wechat-unavailable')
    }
    const reply = z.object({ openid: z.string().optional(), errcode: z.number().optional() }).safeParse(payload)
    if (!reply.success) throw new JobError(503, 'wechat-unavailable')
    if (reply.data.errcode) {
      if ([40029, 40163].includes(reply.data.errcode)) throw new JobError(403, 'wechat-login-refused')
      throw new JobError(503, 'wechat-unavailable')
    }
    if (!reply.data.openid) throw new JobError(503, 'wechat-unavailable')
    const matched = members.get(reply.data.openid)
    if (matched?.org !== actor.org || matched.user !== actor.user) throw new JobError(403, 'wechat-binding-refused')
  }
}
