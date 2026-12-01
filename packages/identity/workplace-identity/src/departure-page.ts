/** Localized custody and external withdrawal receipts in the group console. */
import { escape as e } from './page.ts'
import type { Departures } from './departures.ts'

const en = {
  title: 'Departure and handover',
  receiver: 'Receiving employee',
  assets: 'Enterprise resources',
  document: 'Company document',
  assistant: 'Department assistant',
  owner: 'Responsible administrator',
  attempt: 'Attempt',
  retry: 'Retry withdrawal',
  pending: 'Waiting to send',
  sending: 'Awaiting provider reply',
  confirmed: 'Provider confirmed',
  failed: 'Failed',
  unknown: 'Outcome unknown',
  shared: 'Shared account retained',
  unverified: 'Grant requires verification',
  none: 'No resource transfer',
  unassigned: 'Choose a recipient',
  register: 'Register as company document',
  mine: 'Enterprise resources in my custody',
  withdraw: 'Withdraw assistant',
  registerHelp: 'Registered documents keep their ID and revision history when custody moves to another employee.',
  caseId: 'Departure receipt',
  time: 'Last attempt',
  noWork: 'No external withdrawal required',
  cleanup: 'Local credential cleanup needs retry',
  refresh: 'Refresh receipts',
  providerRef: 'Provider reference',
  retryCleanup: 'Retry local cleanup',
  checkProvider: 'Check the grant with the provider before sending another withdrawal.',
  reasons: {
    'rate-limited': 'Provider rate limit',
    network: 'Connection interrupted',
    scope: 'Grant or account changed',
    expired: 'Grant expired',
    unavailable: 'Provider unavailable',
    invalid: 'Invalid response',
    unknown: 'No confirmation',
    cancelled: 'Request cancelled',
    interrupted: 'Service restarted',
  } as Record<string, string>,
}
const zh: typeof en = {
  title: '离职与资源交接',
  receiver: '接收员工',
  assets: '企业资源',
  document: '企业文档',
  assistant: '部门助手',
  owner: '处理责任人',
  attempt: '尝试记录',
  retry: '重试外部撤权',
  pending: '待发送',
  sending: '等待平台回执',
  confirmed: '平台已确认',
  failed: '撤权失败',
  unknown: '结果待核实',
  shared: '共享账号已保留',
  unverified: '原授权待核实',
  none: '无需转交资源',
  unassigned: '选择接收人',
  register: '登记为企业文档',
  mine: '我负责的企业资源',
  withdraw: '撤回助手',
  registerHelp: '登记后的文档可随员工离职交接，保留原文件编号和版本记录。',
  caseId: '离职回执',
  time: '最近尝试',
  noWork: '无需外部撤权',
  cleanup: '本机凭据清理待重试',
  refresh: '刷新回执',
  providerRef: '平台请求编号',
  retryCleanup: '重试本机凭据清理',
  checkProvider: '请先到外部平台核对授权状态，再决定是否重新发送撤权请求。',
  reasons: {
    'rate-limited': '平台限流',
    network: '连接中断',
    scope: '授权或账号已变更',
    expired: '授权已过期',
    unavailable: '服务暂不可用',
    invalid: '平台响应无效',
    unknown: '未收到确认',
    cancelled: '请求已取消',
    interrupted: '服务已重启',
  },
}
/** Select the labels used in custody registration and departure review.
 * @param language Display language.
 * @returns Localized labels.
 */
export function departureLabels(language: string): typeof en {
  return language === 'en' ? en : zh
}
type Post = (path: string, fields: string, caption: string) => string
const hidden = (key: string, value: string) => '<input type="hidden" name="' + key + '" value="' + e(value) + '">'
/** Render the authorized company's handovers with attempt history and stale-safe retry actions.
 * @param rows Redacted receipts in the caller's scope.
 * @param language Display language.
 * @param post Session-bound action form renderer.
 * @param admin Whether to show administrative retries.
 * @returns Receipt history and recovery actions.
 */
export function departureHistory(
  rows: ReturnType<Departures['receipts']>,
  language: string,
  post: Post,
  admin: boolean,
): string {
  const [first] = rows
  if (!first) return ''
  const c = departureLabels(language)
  const cases = rows.toReversed().map((r) => {
    const assets = r.assets.map(a => `<li>${c[a.kind]} · ${e(a.name)}</li>`).join('')
    const jobs = r.jobs
      .map((j) => {
        const attempts = j.attempts
          .map((a) => {
            const reason = a.reason ? ' · ' + e(c.reasons[a.reason] ?? c.unknown) : ''
            const references = a.references?.length
              ? `<small>${c.providerRef} · ${a.references.map(e).join(', ')}</small>`
              : ''
            return `<li><time datetime="${e(a.started)}">${e(a.started.slice(0, 19).replace('T', ' '))} UTC</time> · ${e(a.by)} · ${c[a.status]}${reason}<small>${e(a.id)}</small>${references}</li>`
          })
          .join('')
        const history = attempts
          ? `<details><summary>${c.attempt} (${j.attempts.length})</summary><ol>${attempts}</ol></details>`
          : ''
        const cleanup = j.cleanup === 'failed'
        const retry =
          admin && (['failed', 'unknown'].includes(j.status) || cleanup)
            ? post(
              'departure-retry',
              hidden('id', r.id) +
                  hidden('job', j.id) +
                  hidden('attempt', j.attempts.at(-1)?.id ?? '') +
                  hidden('target', r.user),
              cleanup ? c.retryCleanup : c.retry,
            )
            : ''
        const hint = cleanup ? c.cleanup : j.status === 'unknown' ? c.checkProvider : ''
        const badge = j.status === 'confirmed' ? 'live' : j.status === 'shared' ? 'blue' : 'pending'
        return `<div class="withdrawal"><header><strong>${e(j.connector)}</strong><span class="badge ${badge}">${c[j.status]}</span></header><small>${e(j.id)}</small>${history}${hint ? '<p>' + hint + '</p>' : ''}${retry}</div>`
      })
      .join('')
    const names = e(r.user) + (r.successor ? ' → ' + e(r.successor) : '')
    return `<article><h3>${names}</h3><small>${c.caseId} · ${e(r.id)}</small><p>${c.owner} · ${e(r.responsible)}</p>${assets ? '<ul>' + assets + '</ul>' : ''}${jobs || '<p>' + c.noWork + '</p>'}</article>`
  })
  return `<section class="panel departure-receipts"><h2>${c.title}</h2>${cases.join('')}${post('console', hidden('target', first.user), c.refresh)}</section>`
}
