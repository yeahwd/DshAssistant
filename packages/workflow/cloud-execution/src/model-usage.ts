/** Account-visible usage from the Session's own recorded model attempts. */
import { deriveTurnTokenUsage, type TurnTokenUsage } from '@deepseek-ai/dsh-token-meter/client'
import type { SessionLogSnapshot } from '@deepseek-ai/dsh-session-query'

interface TurnStatement { turn: number; usage: TurnTokenUsage | null }

/** Read turn totals without attributing an inherited prefix or pricing incomplete usage.
 * @param snapshot Host-observed Session journal.
 * @returns One disclosure per local turn. Null usage requires provider reconciliation.
 */
export function modelUsage(snapshot: SessionLogSnapshot): TurnStatement[] {
  const rows: TurnStatement[] = []
  let open: { start: number; row: TurnStatement } | undefined
  for (const [i, event] of snapshot.events.entries()) {
    if (i < snapshot.inheritedEventCount) continue
    if (event.type === 'turn/start') {
      const row: TurnStatement = { turn: event.data.turn, usage: null }
      rows.push(row)
      open = { start: i, row }
    } else if (event.type === 'turn/end' && open) {
      if (event.data.reason.kind !== 'interrupted' && event.data.reason.kind !== 'forked')
        open.row.usage = deriveTurnTokenUsage(snapshot.events.slice(open.start, i + 1)) ?? null
      open = undefined
    }
  }
  return rows
}
