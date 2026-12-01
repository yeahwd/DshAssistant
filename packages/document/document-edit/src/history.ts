/** Session replay of review decisions and the latest reversible file change. */
import { z } from 'zod'
import type { EditProposal, ProposalId, TextChange } from './types.ts'

const change = z.object({ offset: z.number().int().nonnegative(), before: z.string(), after: z.string() })
const proposal = z.object({
  id: z.string().transform(value => value as ProposalId), version: z.string(),
  start: z.number().int().nonnegative(), end: z.number().int().nonnegative(), before: z.string(), after: z.string(),
})
const file = z.object({
  version: z.string(), change: change.nullable(), undone: z.boolean(), proposal: proposal.nullable(),
})

/** One entry per edited file, with one reversible write and the current review. */
export const historySchema = z.record(z.string(), file)
/** Latest review and reversible edit by canonical file key. */
export type EditHistory = z.infer<typeof historySchema>
/** File history operation emitted by the editor. */
export type EditRecord =
  | { kind: 'propose'; path: string; proposal: EditProposal }
  | { kind: 'reject'; path: string; id: ProposalId }
  | { kind: 'intent'; path: string; base: string; change: TextChange; action: WriteAction; proposalId: ProposalId | null }
  | { kind: 'written'; path: string; base: string; version: string; change: TextChange; action: WriteAction; proposalId: ProposalId | null }
/** User decision that initiated a guarded write. */
export type WriteAction = 'manual' | 'accept' | 'undo' | 'redo'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** File splices and review decisions, replayed without writing files. */
    'document-edit/change': EditRecord
  }
}

/**
 * Recover editor state from a recorded action.
 * @param state Recovered document history.
 * @param entry Next recorded action.
 * @returns Updated history.
 */
export function replay(state: EditHistory, entry: EditRecord): EditHistory {
  if (entry.kind === 'intent') return state
  const previous = state[entry.path] ?? { version: '', change: null, undone: false, proposal: null }
  if (entry.kind === 'propose') return { ...state, [entry.path]: { ...previous, proposal: entry.proposal } }
  if (entry.kind === 'reject') return { ...state, [entry.path]: { ...previous, proposal: null } }
  const reversible = entry.action === 'undo'
    ? { offset: entry.change.offset, before: entry.change.after, after: entry.change.before }
    : entry.change
  return { ...state, [entry.path]: { version: entry.version, change: reversible, undone: entry.action === 'undo', proposal: null } }
}
