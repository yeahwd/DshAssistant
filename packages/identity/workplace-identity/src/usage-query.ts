/** Read-only group reporting over model attempts and internal worker settlements. */
import type { Context } from '@deepseek-ai/cordis'
import type { Reconciliation } from './reconciliation.ts'

/** Aggregate one authorized company statement by department, resource and assistant.
 * @param statement Authorized source records.
 * @returns Reconciled totals and auditable individual attempts.
 */
function summarize({ org, models, workers }: ReturnType<Reconciliation['entries']>) {
  const totals = new Map<
    string,
    {
      department: string | null
      resource: string
      assistant: string | null
      attempts: number
      tokens: number | null
      units: number | null
    }
  >()
  const receipts = new Map<string, number | null>()
  const bucket = (department: string | null, resource: string, assistant: string | null) => {
    const key = JSON.stringify([department, resource, assistant])
    let row = totals.get(key)
    if (!row) {
      row = {
        department,
        resource,
        assistant,
        attempts: 0,
        tokens: resource === 'worker' ? null : 0,
        units: resource === 'worker' ? 0 : null,
      }
      totals.set(key, row)
    }
    row.attempts++
    return row
  }
  const items = models.map((model) => {
    const key = model.receipt && JSON.stringify([model.org, model.user, model.resource, model.receipt])
    const duplicate = !!key && receipts.has(key)
    const row = bucket(model.department, 'model/' + model.resource, model.assistant)
    if (key && !duplicate) receipts.set(key, model.tokens)
    if (!duplicate) row.tokens = row.tokens === null || model.tokens === null ? null : row.tokens + model.tokens
    else if (key && receipts.get(key) !== model.tokens) row.tokens = null
    return { ...model, duplicate }
  })
  for (const worker of workers ?? []) {
    const row = bucket(worker.department, 'worker', null)
    row.units = row.units === null || worker.units === null ? null : row.units + worker.units
  }
  const charged = items.filter(row => !row.duplicate)
  const knownTokens =
    charged.length &&
    charged.every(row => row.tokens !== null) &&
    !Array.from(totals.values()).some(row => row.resource !== 'worker' && row.tokens === null)
  return {
    org,
    models: items,
    workers,
    totals: Array.from(totals.values()),
    summary: {
      tokens: knownTokens ? charged.reduce((n, row) => n + (row.tokens ?? 0), 0) : null,
      units:
        workers?.length && workers.every(row => row.units !== null)
          ? workers.reduce((n, row) => n + (row.units ?? 0), 0)
          : null,
      latest:
        [...models.map(row => row.at), ...(workers ?? []).flatMap(row => (row.at ? [row.at] : []))].sort().at(-1) ??
        null,
    },
  }
}
/** Scoped model attempts, worker entries and usage totals shown in the console. */
export type CompanyUsageStatement = ReturnType<typeof summarize>

declare module '@deepseek-ai/cordis' {
  interface Context {
    workplaceUsageReports: GroupUsageReports
  }
}

/** A group report reader retains no usage writer or model credentials. */
export interface GroupUsageReports {
  /** Read current company rows after rechecking the login.
   * @param token Live administrator or auditor login.
   * @param org Company requested.
   * @returns Individual rows and their totals.
   */
  report(token: string, org: string): CompanyUsageStatement
}

/** Install reporting as a child plugin of the governed workplace listener.
 * @param ctx Workplace plugin lifetime.
 * @param entries Read-only company statement source.
 */
export function mountUsageReports(ctx: Context, entries: Reconciliation['entries']):void {
  ctx.plugin({
    name: 'workplace-usage-query',
    apply(scope: Context) {
      scope.provide('workplaceUsageReports', { report: (token, org) => summarize(entries(token, org)) })
    },
  })
}
