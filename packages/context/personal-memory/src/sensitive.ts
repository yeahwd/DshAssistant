/** Conservative rejection of credential-shaped text before durable memory writes. */
import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'

const SENSITIVE = [
  /password|passwd|api[ _-]?key|access[ _-]?token|refresh[ _-]?token|client[ _-]?secret|bearer|密码|口令|密钥|令牌/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
  /[a-z][a-z\d+.-]*:\/\/[^\s/@]+:[^\s/@]+@/i,
  /(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA|ASIA|AIza)[\w-]+/i,
  /[a-z\d_+\/-]{32,}={0,2}/i,
]

/** Reject likely credentials and exact configured API values without returning any secret.
 * @param text Candidate topic and fact.
 * @param credentials Credential provider; failures propagate before any write.
 * @param refs Deployment-declared references to protect, including custom provider keys.
 * @returns Whether the candidate contains sensitive material.
 */
export async function containsSensitive(text: string, credentials: CredentialProvider, refs: readonly string[]): Promise<boolean> {
  if (SENSITIVE.some(pattern => pattern.test(text))) return true
  for (const name of refs) {
    const resolved = await credentials.resolve(credentialRef(name))
    if (resolved !== undefined && text.includes(resolved.value)) return true
  }
  for (const entry of await credentials.listRecords()) {
    if (entry.kind !== 'api-key') continue
    const record = await credentials.readRecord(entry.key)
    if (record?.kind === 'api-key' && record.key !== undefined && text.includes(record.key)) return true
  }
  return false
}
