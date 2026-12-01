/** Recorded connection checks use the ordinary Session APIs and saved provider settings. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalog, ModelSelection, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'

/** Preparation failures are deliberately independent of provider-supplied diagnostics. */
export type ModelCheckFailure = 'catalog' | 'create' | 'selection' | 'submission'

/** Narrow callbacks consumed by the office Models settings contribution. */
export interface ModelCheckOperations {
  /** @returns the current catalog, or null when it cannot be read. */
  catalog(this: void): Promise<ModelCatalog | null>
  /**
   * Create a fresh office Session, select its model and submit a visible verification prompt.
   * @param model - exact saved provider/model route.
   * @param prompt - localized prompt persisted in the new Session.
   * @returns admission receipt, never a claim that inference succeeded.
   */
  start(this: void, model: ModelSelection, prompt: string): Promise<
    { kind: 'started'; sessionId: SessionId } | { kind: 'failed'; failure: ModelCheckFailure; sessionId?: SessionId }
  >
}

/**
 * Bind model checks to the existing Session API; no credentials enter these calls.
 * @param ctx - plugin context declaring remote.session.
 * @returns catalog and task-creation operations with safe failure classifications.
 */
export function modelCheckOperations(ctx: Context): ModelCheckOperations {
  return {
    async catalog() {
      const result = await ctx.remote.session.modelCatalog()
      return result.ok ? result.value : null
    },
    async start(model, prompt) {
      const created = await ctx.remote.session.create({ agentPreset: 'office' })
      if (!created.ok) return { kind: 'failed', failure: 'create' }
      const { sessionId } = created.value
      const selected = await ctx.remote.session.selectModel({ ...model, sessionId })
      if (!selected.ok) return { kind: 'failed', failure: 'selection', sessionId }
      const submitted = await ctx.remote.session.prompt({
        sessionId, requestId: randomUUID() as SessionRequestId, mode: 'queue', content: [{ type: 'text', text: prompt }],
      })
      return submitted.ok ? { kind: 'started', sessionId } : { kind: 'failed', failure: 'submission', sessionId }
    },
  }
}
