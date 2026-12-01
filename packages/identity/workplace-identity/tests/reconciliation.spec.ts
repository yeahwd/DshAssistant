/** Provider receipts must survive transport chunking without changing the employee's response. */
import { Readable } from 'node:stream'
import { expect, it } from 'vitest'
import { UsageReceipt } from '../src/reconciliation.ts'

it('preserves split UTF-8, skips oversized events and counts only provider-reported usage', async () => {
  const text = [
    'data: ' + 'x'.repeat(200),
    'data: {"choices":[{"delta":{"content":"采购"}}]}',
    'data: {"id":"call-17","usage":{"total_tokens":0}}',
    'data: [DONE]',
    '',
  ].join('\r\n')
  const bytes = Buffer.from(text),
    receipt = new UsageReceipt(true, 120),
    received: Uint8Array[] = []
  const chunks = Array.from(bytes, byte => Buffer.of(byte))
  for await (const chunk of receipt.observe(Readable.from(chunks))) received.push(chunk)
  expect(Buffer.concat(received)).toEqual(bytes)
  expect([receipt.receipt, receipt.tokens]).toMatchInlineSnapshot(`
    [
      "call-17",
      0,
    ]
  `)
})

it('retains unknown counts for missing, oversized, or negative provider usage', async () => {
  for (const payload of [
    { id: 'only-id' },
    { usage: { total_tokens: -1 } },
    { usage: { total_tokens: 123 }, text: 'z'.repeat(100) },
  ]) {
    const receipt = new UsageReceipt(false, 48),
      data = Buffer.from(JSON.stringify(payload)),
      received = []
    for await (const chunk of receipt.observe(Readable.from([data]))) received.push(chunk)
    expect(Buffer.concat(received)).toEqual(data)
    expect(receipt.tokens).toBeNull()
  }
})
