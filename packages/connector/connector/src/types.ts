/** Public connection metadata; credentials and OAuth verifiers never cross this interface. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Stable provider registration and persisted connection identity. */
export type ConnectorId = Branded<'ConnectorId'>
/** Provider-verified external account identity. */
export type ConnectorAccountId = Branded<'ConnectorAccountId'>
/** Durable external-write receipt identity. */
export type ConnectorOperationId = Branded<'ConnectorOperationId'>
/** Failure categories determine the safe recovery action. */
export type ConnectorFailure = 'disabled' | 'revoked' | 'expired' | 'scope' | 'network' | 'rate-limited' | 'invalid' | 'cancelled' | 'unknown' | 'unavailable' | 'approval'
/** Non-secret account metadata verified by the provider. */
export interface ConnectorIdentity {
  accountId: ConnectorAccountId
  label: string
  scopes: readonly string[]
  expiresAt?: number
}
/** Durable owner intent; disabling never erases the credential or receipts. */
export interface ConnectorRecord {
  enabled: boolean
  revoked: boolean
  revocationPending: boolean
  authRequired: boolean
}
/** A receipt retains no request body, credentials or provider diagnostic. */
export interface ConnectorOperation {
  id: ConnectorOperationId
  connector: ConnectorId
  operation: string
  accountId: ConnectorAccountId
  status: 'pending' | 'succeeded' | 'unknown' | 'absent'
  /** Provider-owned identifiers used to reconcile the external result. */
  target?: Record<string, string> | undefined
  startedAt: number
}
/** Owner-visible login progress; the consent URL contains no access or refresh token. */
export interface ConnectorAuthorization {
  phase: 'waiting' | 'authorized' | 'cancelled' | 'failed'
  url?: string
  failure?: ConnectorFailure
}
/** Current management view derived from durable intent and current credential metadata. */
export interface ConnectorView {
  id: ConnectorId
  title: string
  enabled: boolean
  status: 'ready' | 'disabled' | 'revoked' | 'disconnected' | 'expired' | 'unavailable'
  identity?: ConnectorIdentity
  authorization?: ConnectorAuthorization
  revocationPending: boolean
  operations: readonly { name: string; write: boolean; scopes: readonly string[] }[]
  pending: readonly ConnectorOperation[]
}
/** Canonical operation output, safe for both the model and owner UI. */
export interface ConnectorResult { value: JsonValue; operationId?: ConnectorOperationId }

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** A committed connection or receipt changed.
     * @mode emit
     * @param id Connection to reload.
     */
    'connectors/changed'(id: ConnectorId): void
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'connectors/failed': { kind: ConnectorFailure }
  }
}
