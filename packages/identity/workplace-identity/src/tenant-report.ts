/** Usage, monitoring and statistics presentations over the selected company's redacted execution ledger. */
import type { CompanyUsageStatement } from './usage-query.ts'
import { escape as e } from './page.ts'

const hidden = (key: string, value: string) => '<input type="hidden" name="' + key + '" value="' + e(value) + '">'
/** Render a data table with headings and an accessible empty row.
 * @param headings Localized column headings.
 * @param rows Escaped cells or trusted controls.
 * @param empty Localized empty state.
 * @returns Table inside its own horizontal scroll area.
 */
export function tenantTable(headings: string[], rows: string[][], empty: string): string {
  return (
    '<div class="tablewrap tenant-table"><table><thead><tr>' +
    headings.map(h => '<th scope="col">' + e(h) + '</th>').join('') +
    '</tr></thead><tbody>' +
    (rows.length
      ? rows.map(r => '<tr>' + r.map(x => '<td>' + x + '</td>').join('') + '</tr>').join('')
      : '<tr><td class="empty" colspan="' + headings.length + '">' + e(empty) + '</td></tr>') +
    '</tbody></table></div>'
  )
}
/** UTC start date for the selected reporting window.
 * @param range Selected interval.
 * @param day Configured first day of the billing cycle.
 * @param now Reporting clock.
 * @returns Inclusive UTC day start.
 */
export function reportStart(range: string, day: number, now: Date): number {
  const year = now.getUTCFullYear(),
    month = now.getUTCMonth(),
    today = now.getUTCDate()
  return range === 'cycle'
    ? Date.UTC(year, month - (today < day ? 1 : 0), day)
    : Date.UTC(year, month, today - (range === '7' ? 6 : range === '30' ? 29 : 0))
}
/** Count measured tokens once per upstream receipt within the selected attempts.
 * @param rows Attempts in the selected period and grouping.
 * @param all Company statement used to detect conflicting receipt measurements across periods.
 * @returns Measured tokens, or null when a reliable total is unavailable.
 */
export function measuredTokens(
  rows: CompanyUsageStatement['models'],
  all: CompanyUsageStatement['models'],
): number | null {
  const source = new Map<string, number | null>()
  const key = (r: (typeof rows)[number]) => (r.receipt ? JSON.stringify([r.user, r.resource, r.receipt]) : r.id)
  for (const r of all) {
    const k = key(r)
    if (!source.has(k)) source.set(k, r.tokens)
    else if (source.get(k) !== r.tokens) source.set(k, null)
  }
  let sum = 0
  if (!rows.length) return null
  for (const r of rows) {
    const value = source.get(key(r))
    if (value == null) return null
    if (!r.duplicate) sum += value
  }
  return sum
}
/** Render filters, groupings and trace drilldowns using authorized company records.
 * @param input Current selection, source records and session-bound forms.
 * @returns Operator view without message bodies or upstream credentials.
 */
export function tenantReport(input: {
  id: string
  en: boolean
  form: URLSearchParams
  report: CompanyUsageStatement | undefined
  billingDay: number
  department: (id: string) => string
  act: (action: string, fields: string, caption: string, style?: string, attrs?: string) => string
  trace: (id: string) => string
}): string {
  const { id, en, form, report, department, act, trace } = input,
    t = (z: string, a: string) => (en ? a : z)
  const ranges = [
    ['cycle', t('当前周期', 'Billing cycle')],
    ['today', t('今天', 'Today')],
    ['7', t('近 7 天', 'Last 7 days')],
    ['30', t('近 30 天', 'Last 30 days')],
  ]
  const inputRange = form.get('period') ?? (id === 'monitor' ? 'today' : 'cycle'),
    range = ranges.some(([key]) => key === inputRange) ? inputRange : 'cycle'
  const search = form.get('lookup')?.trim() ?? '',
    from = reportStart(range, input.billingDay, new Date())
  const filters = act(
    'console',
    hidden('by', form.get('by') ?? 'member') +
      '<label>' +
      t('时间范围', 'Period') +
      '<select name="period">' +
      ranges
        .map(
          ([key, name]) =>
            '<option value="' + key + '"' + (key === range ? ' selected' : '') + '>' + name + '</option>',
        )
        .join('') +
      '</select></label><label>' +
      t('搜索', 'Search') +
      '<input name="lookup" value="' +
      e(search) +
      '" maxlength="120"></label>',
    t('查询', 'Apply'),
  )
  if (!report)
    return (
      '<section class="panel">' +
      t('当前部署未接入用量账本。', 'The usage ledger is unavailable in this deployment.') +
      '</section>'
    )
  const grouped = id === 'member-usage' || id === 'org-usage' || id === 'app-usage' || id === 'breakdown'
  const rows = report.models.filter(
    r =>
      Date.parse(r.at) >= from &&
      (!search ||
        [r.resource, r.user, r.id, r.request, r.receipt ?? '', r.assistant ?? '', department(r.department ?? '')].some(
          v => v.toLowerCase().includes(search.toLowerCase()),
        )),
  )
  const jobs = (report.workers ?? []).filter(
    r =>
      r.at &&
      Date.parse(r.at) >= from &&
      (!search ||
        [r.id, r.user, r.state, department(r.department ?? '')].some(v =>
          v.toLowerCase().includes(search.toLowerCase()),
        )),
  )
  const empty = t('当前筛选范围内没有记录', 'No records match the filters'),
    unknown = t('待核对', 'Unreported')
  const number = (v: number | null) => (v === null ? unknown : v.toLocaleString(en ? 'en' : 'zh-CN'))
  const tokens = (list: typeof rows) => measuredTokens(list, report.models)
  const states: Record<string, string> = {
    completed: t('成功', 'Completed'),
    failed: t('失败', 'Failed'),
    pending: t('处理中', 'Pending'),
    interrupted: t('中断', 'Interrupted'),
  }
  const card = (label: string, value: string) => '<div><small>' + label + '</small><strong>' + value + '</strong></div>'
  let content = '<div class="tenant-tools">' + filters + '</div>'
  if (id === 'agent-sessions') {
    const requests = Map.groupBy(rows, row => row.request)
    return (
      content +
      '<section class="panel"><h2>' +
      t('请求与重试', 'Requests and retries') +
      '</h2>' +
      tenantTable(
        [t('请求编号', 'Request'), t('调用次数', 'Attempts'), t('最近状态', 'Latest status'), t('成员', 'Member')],
        Array.from(requests, ([key, list]) => {
          const last = list.reduce((latest, row) => row.at.localeCompare(latest.at) > 0 ? row : latest)
          return [trace(key), String(list.length), e(states[last.state] ?? last.state), e(last.user)]
        }),
        empty,
      ) +
      '<p class="tenant-info">' +
      t(
        '本页按办公助手请求分组。云端智能体会话服务尚未接入。',
        'Grouped by office request. A cloud agent session service is not connected.',
      ) +
      '</p></section>'
    )
  }
  if (id === 'ledger' && jobs.length)
    content +=
      '<section class="panel"><h2>' +
      t('作业用量', 'Worker usage') +
      '</h2>' +
      tenantTable(
        [t('作业', 'Job'), t('成员', 'Member'), t('内部单位', 'Internal units')],
        jobs.map(r => [e(r.id), e(r.user), number(r.units)]),
        empty,
      ) +
      '</section>'
  if (id === 'runtimes') {
    return (
      content +
      '<section class="panel">' +
      (report.workers === null
        ? t('此公司没有接入作业执行器。', 'No job provider is available for this company.')
        : tenantTable(
          [t('作业编号', 'Job'), t('执行人', 'Member'), t('运行状态', 'State'), t('内部用量', 'Internal units')],
          jobs.map(j => [e(j.id), e(j.user), e(j.state), number(j.units)]),
          empty,
        )) +
      '</section>'
    )
  }
  if (id === 'analytics' || id === 'monitor') {
    const failed = rows.filter(r => r.state === 'failed' || r.state === 'interrupted').length
    content +=
      '<section class="panel"><h2>' +
      t('指标概览', 'Metrics') +
      '</h2><div class="tenant-kpis">' +
      card(t('模型调用次数', 'Model attempts'), String(rows.length)) +
      card(t('活跃成员', 'Active members'), String(new Set(rows.map(r => r.user)).size)) +
      card(t('Tokens 用量', 'Token usage'), number(tokens(rows))) +
      card(t('失败或中断', 'Failed or interrupted'), String(failed)) +
      '</div></section>'
    const days = new Map<string, typeof rows>()
    for (const row of rows) {
      const day = row.at.slice(0, 10),
        list = days.get(day) ?? []
      list.push(row)
      days.set(day, list)
    }
    const max = Math.max(1, ...Array.from(days.values(), list => list.length))
    if (id === 'monitor') {
      const models = Map.groupBy(rows, r => r.resource)
      content +=
        '<section class="panel"><h2>' +
        t('模型运行状态', 'Model health') +
        '</h2>' +
        tenantTable(
          [
            t('模型', 'Model'),
            t('处理中', 'Pending'),
            t('失败或中断', 'Failed or interrupted'),
            t('最近请求', 'Latest request'),
          ],
          Array.from(models, ([name, list]) => [
            e(name),
            String(list.filter(r => r.state === 'pending').length),
            String(list.filter(r => r.state === 'failed' || r.state === 'interrupted').length),
            trace(list.reduce((latest, row) => row.at.localeCompare(latest.at) > 0 ? row : latest).request),
          ]),
          empty,
        ) +
        '</section>'
    }
    return (
      content +
      '<section class="panel"><h2>' +
      t('调用趋势', 'Request trend') +
      '</h2>' +
      tenantTable(
        [
          t('日期（UTC）', 'Day (UTC)'),
          t('调用量', 'Requests'),
          t('活跃成员', 'Active members'),
          t('Tokens 用量', 'Tokens'),
        ],
        [...days]
          .sort(([a], [b]) => b.localeCompare(a))
          .map(([day, list]) => [
            day,
            '<span class="spark"><meter min="0" max="' +
              max +
              '" value="' +
              list.length +
              '"></meter>' +
              list.length +
              '</span>',
            String(new Set(list.map(r => r.user)).size),
            number(tokens(list)),
          ]),
        empty,
      ) +
      '</section>'
    )
  }
  if (grouped) {
    const byDept = id === 'org-usage' || (id === 'breakdown' && form.get('by') === 'department'),
      byApp = id === 'app-usage'
    if (id === 'breakdown')
      content +=
        '<nav class="tenant-tabs" aria-label="' + t('统计维度', 'Statistics grouping') + '">' +
        ([
          ['member', t('成员明细', 'Members')],
          ['department', t('部门明细', 'Departments')],
        ] as const)
          .map(([by, label]) =>
            act('console', hidden('by', by) + hidden('period', range) + hidden('lookup', search), label, '',
              (byDept ? by === 'department' : by === 'member') ? 'aria-current="page"' : ''),
          )
          .join('') +
        '</nav>'
    const groups = new Map<string, typeof rows>()
    for (const r of rows) {
      const key = byDept ? department(r.department ?? '') : byApp ? (r.assistant ?? r.resource) : r.user
      const list = groups.get(key) ?? []
      list.push(r)
      groups.set(key, list)
    }
    return (
      content +
      '<section class="panel">' +
      tenantTable(
        [
          byDept ? t('部门', 'Department') : byApp ? t('应用 / 模型', 'App / model') : t('成员', 'Member'),
          t('模型调用', 'Model requests'),
          t('成功次数', 'Completed'),
          t('Tokens 用量', 'Token usage'),
          t('最近调用（UTC）', 'Latest request (UTC)'),
        ],
        [...groups]
          .sort((a, b) => b[1].length - a[1].length)
          .map(([key, list]) => [
            e(key),
            String(list.length),
            String(list.filter(r => r.state === 'completed').length),
            number(tokens(list)),
            e(
              list
                .map(r => r.at)
                .reduce((latest, timestamp) => timestamp > latest ? timestamp : latest)
                .slice(0, 19)
                .replace('T', ' '),
            ),
          ]),
        empty,
      ) +
      '</section>'
    )
  }
  if (id === 'dialogue-log')
    content +=
      '<p class="tenant-info">' +
      t(
        '本部署记录请求元数据。对话正文未采集。',
        'Only request metadata is collected. Conversation bodies are unavailable.',
      ) +
      '</p>'
  return (
    content +
    '<section class="panel">' +
    tenantTable(
      [
        t('请求编号', 'Request ID'),
        t('时间（UTC）', 'Time (UTC)'),
        t('成员', 'Member'),
        t('模型', 'Model'),
        t('状态', 'Status'),
        t('Tokens 用量', 'Token usage'),
        t('上游回执', 'Upstream receipt'),
      ],
      rows
        .toSorted((a, b) => b.at.localeCompare(a.at))
        .map(r => [
          id === 'traces' ? e(r.request) + '<small class="block">' + e(r.id) + '</small>' : trace(r.request),
          e(r.at.slice(0, 19).replace('T', ' ')),
          e(r.user),
          e(r.resource),
          states[r.state] ?? r.state,
          number(r.tokens),
          e(r.receipt ?? unknown),
        ]),
      empty,
    ) +
    '</section>'
  )
}
