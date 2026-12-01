/** Constant-size latest-turn outcome for Session lists, independent of live Agent ownership. */
import type { SessionOutcome } from './types.ts'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

const outcomeSchema = z.enum(['completed', 'stopped', 'failed', 'blocked', 'limited', 'incomplete']).nullable()

/** Durable outcome facts; a started turn without an ending is incomplete until an ending arrives. */
export const sessionOutcomeDefinition = {
  key: 'sessionOutcome',
  stateVersion: 1,
  stateSchema: outcomeSchema,
  init: (): SessionOutcome => null,
  apply: (state, event) => {
    if (event.type === 'turn/start') return 'incomplete'
    if (event.type !== 'turn/end') return state
    switch (event.data.reason.kind) {
      case 'completed': return 'completed'
      case 'aborted': return 'stopped'
      case 'error': return 'failed'
      case 'blocked': return 'blocked'
      case 'max-tokens': return 'limited'
      // Interrupted, forked and extension-owned endings do not establish successful completion.
      default: return 'incomplete'
    }
  },
  wire: { viewSchema: outcomeSchema, view: (state: SessionOutcome) => state },
} satisfies ProjectionDefinition<'sessionOutcome', SessionOutcome>
