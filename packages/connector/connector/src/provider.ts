/** Host-only provider registration and execution obligations. */
import type { AuthorizationSession } from '@deepseek-ai/dsh-authorization'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ConnectorOperation, ConnectorFailure, ConnectorId, ConnectorIdentity, ConnectorOperationId } from './types.ts'

/** One explicitly scoped provider action. */
export interface ConnectorAction {
  name: string
  description: string
  parameters: JsonSchemaNode
  scopes: readonly string[]
  write: boolean
  /** Validate model and direct API arguments before sending any request.
   * @param input Untrusted arguments.
   * @returns Validated JSON arguments.
   */
  parse(input: unknown): JsonValue
}
/** Provider owns protocol details; consumers call the connection owner, never this object directly. */
export interface ConnectorProvider {
  id: ConnectorId
  title: string
  credentialKey: CredentialKey
  actions: readonly ConnectorAction[]
  /** Obtain a new grant; use session.commit after checking cancellation.
   * @param session Attempt-scoped interaction and guarded credential commit.
   */
  authorize(session: AuthorizationSession): Promise<void>
  /** Interpret only this provider's stored format.
   * @param record Current private credential.
   * @returns Verified account and granted scopes, or undefined when absent.
   */
  identity(record: CredentialRecord | undefined): ConnectorIdentity | undefined
  /** Enumerate values that must be removed from any emitted result.
   * @param record Current private credential.
   * @returns Access, refresh and other secret values.
   */
  secrets(record: CredentialRecord): readonly string[]
  /** Rotate within the credential store's exclusive mutation.
   * @param record Current grant.
   * @param signal Cancellation.
   * @returns New private credential.
   */
  refresh(record: CredentialRecord, signal: AbortSignal): Promise<CredentialRecord>
  /** Revoke remotely; rejection leaves a locally blocked, retryable revocation.
   * @param record Grant being revoked.
   * @param signal Cancellation.
   * @returns Explicit remote acknowledgement with any returned request references. An empty return cannot confirm an enterprise withdrawal.
   */
  revoke(record: CredentialRecord, signal: AbortSignal): Promise<void | { references:string[] }>
  /** Perform exactly one external request; never repeat a write after an ambiguous failure.
   * @param action Registered action name.
   * @param input Parsed arguments.
   * @param record Current grant.
   * @param signal Cancellation.
   * @param operationId Stable receipt identifier for writes.
   * @returns Provider data without diagnostics or credentials.
   */
  execute(
    action: string, input: JsonValue, record: CredentialRecord, signal: AbortSignal, operationId?: ConnectorOperationId,
  ): Promise<JsonValue>
  /** Select the non-secret resource identifiers required for a later status check.
   * @param action Registered write.
   * @param input Validated arguments.
   * @returns Resource identifiers when the provider can read the resulting state.
   */
  reconciliationTarget?(action: string, input: JsonValue): ConnectorOperation['target']
  /** Read the external effect of an earlier write without resubmitting it.
   * @param operationId Saved write identity.
   * @param record Same-account grant.
   * @param signal Cancellation.
   * @param operation Original write receipt, including its optional status lookup identifiers.
   * @returns Confirmed effect or absence; otherwise the receipt stays unknown.
   */
  reconcile(operationId: ConnectorOperationId, record: CredentialRecord, signal: AbortSignal, operation: ConnectorOperation): Promise<'succeeded' | 'absent' | 'unknown'>
}
/** Structured failure containing no raw provider response or secret.
 * @param kind Recovery classification.
 * @returns Safe Remote failure.
 */
export function connectorFailure(kind: ConnectorFailure): RemoteError<'connectors/failed'> {
  const message = kind === 'unknown' ? 'The write outcome is unknown. Check its external result before submitting another write.'
    : kind === 'expired' ? 'Authorization is required. Reauthorize the account before continuing.'
      : kind === 'scope' ? 'This account lacks the required permission. Review its granted scopes.'
        : `Connection operation failed: ${kind}`
  return new RemoteError('connectors/failed', message, { kind })
}
