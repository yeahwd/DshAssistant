/** Three real Feishu registrations with synthetic grants for rendered management acceptance. */
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import * as Feishu from '@deepseek-ai/dsh-connector-feishu'
export const inject = ['appReady', 'webServer', 'connectors', 'credentials', 'authorization']
export function apply(ctx) {
  ctx.effect(() => ctx.appReady.onReady(async () => {
    const origin = ctx.webServer.getOrigin()
    const connections = ['calendar', 'documents', 'messaging'].map(family => ({ id: `feishu-${family}`, title: `Feishu ${family}`, family, clientId: 'browser-app', clientSecretRef: 'FEISHU_TEST_SECRET', resourceIds: [`test-${family}`], allowWrites: false }))
    await ctx.plugin(Feishu, { connections, issuer: origin, authorizationEndpoint: `${origin}/unused/authorize`, tokenEndpoint: `${origin}/unused/token`, revocationEndpoint: `${origin}/unused/revoke`, userInfoEndpoint: `${origin}/unused/me`, apiOrigin: origin, allowLoopbackHttp: true, requestTimeoutMs: 30000, attemptTimeoutMs: 300000, maxResponseBytes: 4096 })
    for (const connection of connections) await ctx.credentials.modifyRecord(credentialKey('connector-feishu', connection.id), async () => ({ kind: 'grant', payload: { version: 1, clientId: 'browser-app', issuer: origin, accessToken: 'browser-feishu-private', accountId: 'test-tenant:test-user', label: 'Dedicated Feishu test account', scopes: ['calendar:calendar.event:read', 'docx:document:readonly', 'im:message:readonly', 'im:message.group_msg:get_as_user'], expiresAt: Date.now() + 3600000 } }))
  }))
}
