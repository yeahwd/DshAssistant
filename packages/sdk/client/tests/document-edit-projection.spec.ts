/** Editor events forwarded through the SDK protocol preserve the main assistant reply. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { createProcessDeepSeekHarness } from '../src/api.ts'

function isEditEvent(event: unknown): boolean {
  return typeof event === 'object' && event !== null && 'type' in event
    && (event.type === 'document-edit/request' || event.type === 'document-edit/change' || event.type === 'document-edit/word' || event.type === 'document-edit/workbook'
      || event.type === 'document-edit/presentation')
}

it('forwards document requests, workbook reviews and saved changes alongside the original reply', async () => {
  const expected = JSON.parse(await readFile(new URL('./expected/document-edit-projection.json', import.meta.url), 'utf8')) as {
    finalResponse: string
    auditEvents: Record<string, unknown>[]
  }
  const harness = createProcessDeepSeekHarness({
    command: process.execPath, args: [fileURLToPath(new URL('./fake-runtime.ts', import.meta.url))],
    environment: () => ({ ...process.env, FAKE_TEXT: expected.finalResponse, FAKE_SESSION_EVENTS: JSON.stringify(expected.auditEvents) }),
    description: 'Markdown Session events', initializeTimeoutMs: 5000,
  })
  try {
    const result = await harness.run([{ type: 'text', text: 'Review this change.' }])
    expect({
      finalResponse: result.finalResponse,
      auditEvents: result.events.filter(isEditEvent),
      auditNotifications: result.notifications.flatMap(notification => notification.method === 'session.event'
        && isEditEvent(notification.params.event) ? [{ method: notification.method, event: notification.params.event }] : []),
      assistantTexts: result.events.flatMap(event => event.type === 'assistant/message'
        ? event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []),
    }).toEqual(expected)
  } finally {
    await harness.close()
  }
})
