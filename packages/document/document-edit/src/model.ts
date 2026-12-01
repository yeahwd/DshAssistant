/** Tool-free replacement generation for an explicit selection. */
import { BlockAssembler, createUserMessage, type Message } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ModelSelection } from '@deepseek-ai/dsh-agent/types'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { deadline } from '@deepseek-ai/dsh-timeout'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap { 'document-edit': true }
}
/** Model input and selection coordinates recorded before dispatch. */
export interface DocumentEditModelRequest {
  route: ModelSelection
  system: string
  messages: Message[]
  maxTokens: number
  version: string
  start: number
  end: number
}
declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Exact tool-free input submitted for a selected document passage. */
    'document-edit/request': DocumentEditModelRequest
  }
}

/**
 * Generate only replacement text with the active Session model.
 * @param agent Editing Session.
 * @param selection Exact selected text and instruction.
 * @param config Execution bounds.
 * @param signal Client cancellation.
 * @param format Syntax of the selected passage.
 * @returns Replacement text.
 */
export async function rewrite(
  agent: Agent,
  selection: { before: string; instruction: string; version: string; start: number; end: number },
  config: { timeoutMs: number; maxOutputTokens: number },
  signal: AbortSignal,
  format: 'markdown' | 'word' | 'workbook' | 'presentation' = 'markdown',
): Promise<string> {
  const route = agent.model.current() ?? agent.ctx.get('agentDefaultModel')?.currentSelection()
  const llm = agent.ctx.get('llm')
  if (!llm || !route) throw new Error('Session model unavailable')
  const system = format === 'presentation'
    ? 'Edit only the selected drawings. Return a JSON array of objects, each containing id copied exactly from an item and only the properties to change. Supported fields: text for an editable shape, x/y/width/height in integer EMUs, flipH for images, accent from accent1 to accent6 for theme fills. Preserve all other properties. Example: [{"id":"selected-id","text":"Approved"}]. Return only the array.'
    : format === 'workbook'
      ? 'Return only a JSON matrix with the same row and column counts as the selected cells. Each cell is a number, boolean, string, or {"formula":"=..."} for a local spreadsheet formula. For example, a two-cell row with a number and a formula is [[7,{"formula":"=A1+2"}]]. Return the array without a wrapper. Preserve unchanged cell input and references. Do not use external resources or markdown fences.'
      : format === 'word' ? 'Rewrite the selected Word text following the instruction. Return only the replacement as a single line of plain text.' : 'Rewrite only the selected Markdown in accordance with the instruction. Return only the replacement text. Preserve Markdown syntax. Do not wrap your answer in an extra code fence.'
  const messages = [createUserMessage({ content: [{ type: 'text', text: JSON.stringify({ instruction: selection.instruction, selected: selection.before }) }], source: { kind: 'user' } })]
  using limit = deadline(signal, config.timeoutMs, 'DOCUMENT_EDIT_TIMEOUT')
  const call = await llm.prepareCall({ ...route, maxTokens: config.maxOutputTokens }, limit.signal)
  agent.session.append('document-edit/request', { route, system, messages, maxTokens: config.maxOutputTokens, version: selection.version, start: selection.start, end: selection.end })
  const assembler = new BlockAssembler()
  let stopped = false
  for await (const chunk of call.stream({ ...call.config, sessionId: agent.id, purpose: 'document-edit', system, messages, signal: limit.signal })) {
    limit.signal.throwIfAborted()
    if (chunk.type === 'finish') stopped = chunk.reason.kind === 'stop'
    assembler.push(chunk)
  }
  limit.signal.throwIfAborted()
  if (!stopped || assembler.finish.kind !== 'stop') throw new Error('Incomplete model response')
  const text = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('')
  if (!text) throw new Error('Empty model response')
  return text
}
