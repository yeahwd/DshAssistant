/** Explicit Feishu operations, resource allowlists and provider request parameters. */
import { z } from 'zod'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { connectorFailure, type ConnectorAction, type ConnectorOperationId } from '@deepseek-ai/dsh-connector'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** A connection grants only one resource family. */
export type Family = 'calendar' | 'documents' | 'messaging'
/** A validated request to a fixed API origin. */
export interface ApiRequest {
  path: string
  method: 'GET' | 'POST' | 'DELETE'
  query: Record<string, string>
  body?: JsonValue
}
/** Action metadata and its private request compiler. */
export interface FeishuAction extends ConnectorAction {
  /** Compile validated arguments; never accept a caller-selected URL.
   * @param input Validated action arguments.
   * @param operationId Owner-issued write receipt.
   * @returns One external request.
   */
  compile(input: JsonValue, operationId?: ConnectorOperationId): ApiRequest
}

const resource = z.string().min(1).max(256).refine(value => value !== '.' && value !== '..' && !/[\u0000-\u001f]/u.test(value))
const page = { pageToken: z.string().max(4096).optional(), pageSize: z.number().int().min(1).max(50) }
const event = z.strictObject({ resourceId: resource, eventId: resource })
const lists = z.strictObject({ resourceId: resource, ...page })
const doc = z.strictObject({ resourceId: resource })
const text = z.strictObject({ resourceId: resource, text: z.string().min(1).max(4000) })
const create = z.strictObject({
  resourceId: resource, summary: z.string().min(1).max(1000),
  start: z.number().int().nonnegative(), end: z.number().int().positive(),
  timeZone: z.string().min(1).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch (_error) { return false }
  }),
}).refine(value => value.end > value.start)
const segment = (value: string) => encodeURIComponent(value)

/** Declare the supported operations for one independently authorized family.
 * @param family Resource family.
 * @param resourceIds Exact resource ids admitted by the deployment.
 * @param allowWrites Whether approval-gated mutations are exposed.
 * @returns Actions with argument validation before network submission.
 */
export function actions(family: Family, resourceIds: readonly string[], allowWrites: boolean): FeishuAction[] {
  function define<T extends { resourceId: string }>(
    name: string, description: string, scopes: string[], write: boolean, schema: z.ZodType<T>,
    compile: (value: T, receipt: string) => ApiRequest,
  ): FeishuAction {
    const parse = (input: unknown): T => {
      const value = schema.safeParse(input)
      if (!value.success) throw connectorFailure('invalid')
      if (!resourceIds.includes(value.data.resourceId)) throw connectorFailure('scope')
      return value.data
    }
    return { name, description, scopes, write, parameters: z.toJSONSchema(schema) as JsonSchemaNode,
      parse: input => z.json().parse(parse(input)),
      compile: (input, receipt) => {
        if (write && receipt === undefined) throw connectorFailure('invalid')
        return compile(parse(input), receipt ?? '')
      } }
  }
  const query = (value: z.infer<typeof lists>) => ({
    page_size: String(value.pageSize), ...(value.pageToken === undefined ? {} : { page_token: value.pageToken }),
  })
  const all: FeishuAction[] = []
  switch (family) {
    case 'calendar':
      all.push(define('list_events', 'Read one page of events from an allowed Feishu calendar. Pass the returned page token to continue.', ['calendar:calendar.event:read'], false,
        lists.extend({ pageSize: z.number().int().min(50).max(1000) }), value => ({ path: `/open-apis/calendar/v4/calendars/${segment(value.resourceId)}/events`, method: 'GET', query: query(value) })))
      all.push(define('get_event', 'Read a Feishu event to verify its times and current state.', ['calendar:calendar.event:read'], false, event,
        value => ({ path: `/open-apis/calendar/v4/calendars/${segment(value.resourceId)}/events/${segment(value.eventId)}`, method: 'GET', query: {} })))
      all.push(define('create_event', 'Create one Feishu event with explicit Unix seconds and IANA time zone. Does not invite attendees.', ['calendar:calendar.event:create'], true, create,
        (value, receipt) => {
          return { path: `/open-apis/calendar/v4/calendars/${segment(value.resourceId)}/events`, method: 'POST', query: { idempotency_key: receipt }, body: {
            summary: value.summary, need_notification: false,
            start_time: { timestamp: String(value.start), timezone: value.timeZone },
            end_time: { timestamp: String(value.end), timezone: value.timeZone },
          } }
        }))
      all.push(define('cancel_event', 'Cancel the specified Feishu event after approval.', ['calendar:calendar.event:delete'], true, event,
        value => ({ path: `/open-apis/calendar/v4/calendars/${segment(value.resourceId)}/events/${segment(value.eventId)}`, method: 'DELETE', query: {} })))
      break
    case 'documents':
      all.push(define('read_document', 'Read the plain text of an allowed Feishu document.', ['docx:document:readonly'], false, doc,
        value => ({ path: `/open-apis/docx/v1/documents/${segment(value.resourceId)}/raw_content`, method: 'GET', query: {} })))
      all.push(define('append_text', 'Append one plain text paragraph to the end of an allowed Feishu document after approval.', ['docx:document:write_only'], true, text,
        (value, receipt) => ({ path: `/open-apis/docx/v1/documents/${segment(value.resourceId)}/blocks/${segment(value.resourceId)}/children`, method: 'POST', query: { client_token: receipt }, body: { index: -1, children: [{ block_type: 2, text: { elements: [{ text_run: { content: value.text } }] } }] } })))
      break
    case 'messaging':
      all.push(define('list_messages', 'Read one page from an allowed Feishu group chat. Pass the returned page token to continue.', ['im:message:readonly', 'im:message.group_msg:get_as_user'], false, lists,
        value => ({ path: '/open-apis/im/v1/messages', method: 'GET', query: { container_id_type: 'chat', container_id: value.resourceId, ...query(value) } })))
      all.push(define('list_attachments', 'List file names and message references from one page of an allowed Feishu chat.', ['im:message:readonly', 'im:message.group_msg:get_as_user'], false, lists,
        value => ({ path: '/open-apis/im/v1/messages', method: 'GET', query: { container_id_type: 'chat', container_id: value.resourceId, ...query(value) } })))
      all.push(define('send_text', 'Send one plain text message to an allowed Feishu group chat after approval.', ['im:message', 'im:message.send_as_user'], true, text,
        (value, receipt) => ({ path: '/open-apis/im/v1/messages', method: 'POST', query: { receive_id_type: 'chat_id' }, body: { receive_id: value.resourceId, msg_type: 'text', content: JSON.stringify({ text: value.text }), uuid: receipt } })))
      break
    default: assertNever(family)
  }
  return all.filter(action => allowWrites || !action.write)
}
