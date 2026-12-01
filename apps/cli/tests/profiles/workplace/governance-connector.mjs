/** Record calls reaching a test connector in the isolated profile. */
import assert from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'
import { credentialKey } from '@deepseek-ai/dsh-credentials'

export const inject = ['connectors', 'credentials', 'connectorAdmission']

export async function apply(ctx, { receipt }) {
  const key = credentialKey('workplace-test', 'mail')
  await ctx.credentials.modifyRecord(key, async () => ({ kind: 'grant', payload: { account: 'test' } }))
  ctx.effect(() => ctx.connectors.register({
    id: 'mail', title: 'Governance test mail', credentialKey: key,
    actions: [{ name: 'read', description: 'Read a test inbox', write: false, scopes: ['read'],
      parameters: { type: 'object', properties: {}, additionalProperties: false }, parse: input => input }],
    identity: record => record ? { accountId: 'test', label: 'Test account', scopes: ['read'] } : undefined,
    secrets: () => [], execute: async () => { await appendFile(receipt, 'read\n'); return { text: 'Inbox checked' } },
    authorize: async () => {}, refresh: async record => record, revoke: async () => {}, reconcile: async () => 'absent',
  }))
  await assert.rejects(ctx.connectors.read('mail', 'read', {}), /scope/i)
}
