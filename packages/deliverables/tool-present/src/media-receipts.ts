/** Session-local creative briefs and provider job ids used for collection and revisions. */
import { z } from 'zod'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { field } from './minimax-media.ts'

const receipt = z.object({ tool: z.string(), brief: z.string().optional(), job: z.string().optional() })
const schema = z.object({ inherited: z.number().int().nonnegative(), calls: z.record(z.string(), receipt) })
type State = z.infer<typeof schema>
const tools = new Set(['office_media_image', 'office_media_audio', 'office_media_video', 'office_media_video_collect'])

/** The host retains one brief per source call so any earlier version can be selected after restart. */
export const mediaReceipts: ProjectionDefinition<'officeMediaReceipts', State> = {
  key: 'officeMediaReceipts', stateSchema: schema, stateVersion: 1,
  init: (_header, inherited) => ({ inherited, calls: {} }),
  apply(state, event) {
    if (event.seq < state.inherited) return state
    if (event.type === 'tool/call') {
      const { callId, name } = event.data
      if (tools.has(name)) return { ...state, calls: { ...state.calls, [callId]: { tool: name } } }
      if (!Object.hasOwn(state.calls, callId)) return state
      const calls = { ...state.calls }
      Reflect.deleteProperty(calls, callId)
      return { ...state, calls }
    }
    if (event.type !== 'tool/result') return state
    const { toolCallId: id, content, isError } = event.data.message
    if (!Object.hasOwn(state.calls, id)) return state
    const text = content.find(block => block.type === 'text')
    const pending = state.calls[id]
    if (!pending) return state
    const calls = { ...state.calls }
    Reflect.deleteProperty(calls, id)
    if (!isError && text?.type === 'text') {
      let value: unknown
      try { value = JSON.parse(text.text) } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        return { ...state, calls }
      }
      const brief = field(value, 'brief'), job = field(value, 'job')
      if (typeof brief === 'string') calls[id] = { tool: pending.tool, brief, ...(typeof job === 'string' && { job }) }
    }
    return { ...state, calls }
  },
}

/**
 * Select a successful source from the current task.
 * @param state - Task-owned receipts.
 * @param id - Previous call.
 * @param allowed - Compatible media tools.
 * @returns The saved brief and optional video job id.
 */
export function findReceipt(state: State, id: string, ...allowed: string[]): z.infer<typeof receipt> {
  const found = Object.hasOwn(state.calls, id) ? state.calls[id] : undefined
  if (!found || !found.brief || !allowed.includes(found.tool)) throw new Error('Choose a successful source call from this task')
  return found
}
