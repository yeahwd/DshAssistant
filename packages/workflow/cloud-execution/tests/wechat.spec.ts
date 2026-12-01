/** Private code exchange and the operator's one-to-one OpenID bindings. */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { openWechat } from '../src/mobile/wechat.ts'
import { settingsSchema } from '../src/provider.ts'

afterEach(() => vi.unstubAllGlobals())
const member = { org: 'north', user: 'sam' }
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wechat-bind-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const secretFile = join(dir, 'secret')
  await writeFile(secretFile, randomBytes(16).toString('hex'), { mode: 0o600 })
  return { secretFile, appId: 'wx0123456789abcdef', bindings: [{ ...member, openid: 'test-openid' }] }
}

it('exchanges only at WeChat and requires the configured user and organization for the verified OpenID', async () => {
  const cfg = await fixture()
  const verify = await openWechat(cfg, 2000)
  const provider = vi.fn(async (url: URL, init: RequestInit) => {
    expect(url.origin + url.pathname).toBe('https://api.weixin.qq.com/sns/jscode2session')
    expect(url.searchParams.get('appid')).toBe(cfg.appId)
    expect(url.searchParams.get('js_code')).toBe('temporary-code')
    expect(init.redirect).toBe('error')
    return Response.json({ openid: 'test-openid', session_key: 'private-response-field' })
  })
  vi.stubGlobal('fetch', provider)
  await verify('temporary-code', member)
  for (const actor of [{ ...member, org: 'south' }, { ...member, user: 'john' }]) {
    await expect(verify('temporary-code', actor)).rejects.toMatchObject({ status: 403 })
  }
  expect(provider).toHaveBeenCalledTimes(3)
})

it('reports rejected codes separately from platform failures without including exchange secrets', async () => {
  const verify = await openWechat(await fixture(), 2000)
  for (const [data, status] of [[{ errcode: 40029 }, 403], [{ errcode: 40163 }, 403], [{ errcode: -1 }, 503],
    [{ openid: 'other' }, 403], [{}, 503], [null, 503]] as const) {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(data)))
    await expect(verify('code', member)).rejects.toMatchObject({ status })
  }
  vi.stubGlobal('fetch', () => Promise.reject(new Error('confidential upstream URL')))
  await expect(verify('code', member)).rejects.toMatchObject({ status: 503, code: 'wechat-unavailable' })
})

it('rejects ambiguous bindings, relative secrets and invalid secret content at startup', async () => {
  const wechat = await fixture()
  const worker = { provider: 'adapter', pollMs: 50, leaseMs: 1000, timeoutMs: 2000, port: 0, maxPending: 8,
    maxBodyBytes: 65536, maxDelaySeconds: 1, wechat }
  expect(settingsSchema.safeParse(worker).success).toBe(true)
  for (const patch of [{ bindings: [...wechat.bindings, ...wechat.bindings] }, { secretFile: 'relative.txt' }]) {
    expect(settingsSchema.safeParse({ ...worker, wechat: { ...wechat, ...patch } }).success).toBe(false)
  }
  await writeFile(wechat.secretFile, 'invalid')
  await expect(openWechat(wechat, 1000)).rejects.toThrow('Invalid WeChat AppSecret')
})
