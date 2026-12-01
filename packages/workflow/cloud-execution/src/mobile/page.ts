/** Localized mobile document tasks, review and shared file navigation. */
const en = {
  title: 'Mobile workspace',
  usage: 'Usage', availableUnits: 'Organization units available', internalUnits: 'Internal job units', rate: 'Rate version',
  reserved: 'Reserved', settled: 'Settled', released: 'Released', refunded: 'Returned', noUsage: 'No metered jobs yet.',
  minorUnits: 'minor units', payments: 'Payment adapter notices', paidNotice: 'Payment received', refundNotice: 'Refund received',
  modelUsage: 'Model usage by session', turn: 'Turn', tokens: 'tokens', unknownUsage: 'Awaiting provider reconciliation',
  inputTokens: 'Uncached input', outputTokens: 'Output', cacheRead: 'Cache read', cacheWrite: 'Cache write',
  chooseSession: 'Select a session', noTurns: 'No local turns recorded.',
  tasks: 'Tasks',
  team: 'Team library',
  signIn: 'Sign in',
  user: 'Account',
  key: 'Account access key',
  signOut: 'Sign out',
  create: 'Create a task',
  titleField: 'Task title',
  file: 'Document attachment (.txt or .md)',
  review: 'Review task',
  confirm: 'Approve and submit',
  back: 'Back',
  target: 'Upload to your private files and run document statistics on the server.',
  attachment: 'Attachment',
  owner: 'Account',
  bytes: 'Bytes',
  history: 'Task history',
  refresh: 'Refresh',
  open: 'Open result',
  result: 'Result',
  desktop: 'Desktop only',
  desktopHelp: 'Open DSH on your computer for local workspace files, applications and desktop control.',
  signInNeeded: 'Sign in to view your tasks and shared files.',
  expired: 'Your session ended. Sign in to reopen your workspace.',
  offline: 'Connection lost. Reconnect to check submitted tasks and continue.',
  unavailable: 'The service is unavailable. Reconnect and refresh.',
  pending: 'Submitting…',
  unknown: 'Submission status is unknown. Refresh history before retrying the same attachment.',
  rejected: 'The request was refused. Check the document, access and available worker capacity.',
  invalid: 'Choose a UTF-8 TXT or Markdown file within the displayed size limit.',
  limit: 'Maximum attachment size',
  ready: 'Connected',
  empty: 'No mobile tasks yet.',
  queued: 'Queued',
  starting: 'Starting',
  running: 'Running',
  settling: 'Finishing',
  succeeded: 'Completed',
  cancelled: 'Cancelled',
  reviewState: 'Needs review',
  shared: 'Shared documents',
  noShared: 'No accessible documents.',
  read: 'Open document',
  accessEnded: 'This document is unavailable. Refresh the library.',
  approved: 'Submitted',
  accept: 'Accept change',
  reject: 'Reject change',
  decision: 'Review proposed change',
  author: 'Proposed by',
  base: 'Base version',
  acceptDetail: 'Publish the following text as the next version.',
  rejectDetail: 'Reject this proposal and keep the current version.',
  apply: 'Confirm decision',
  suggestions: 'Proposed changes',
  applied: 'Decision saved.',
  waiting: 'Checking access…',
  libraryUnavailable: 'The team library is unavailable. Check with your workspace administrator.',
  selected: 'Selected file',
  signedOut: 'Signed out',
  tryAgain: 'Sign in failed. Check your account and access key.',
  document: 'Document',
}
const zh: typeof en = {
  title: '移动工作区',
  usage: '用量明细', availableUnits: '组织可用额度', internalUnits: '任务内部用量单位', rate: '计量版本',
  reserved: '已预占', settled: '已结算', released: '已释放', refunded: '已退回', noUsage: '暂无已计量任务。',
  minorUnits: '最小货币单位', payments: '支付适配器回执', paidNotice: '收到付款回执', refundNotice: '收到退款回执',
  modelUsage: '按会话查看模型用量', turn: '轮次', tokens: '词元', unknownUsage: '待核对提供者用量',
  inputTokens: '未缓存输入', outputTokens: '输出', cacheRead: '缓存读取', cacheWrite: '缓存写入',
  chooseSession: '选择会话', noTurns: '暂无本地轮次记录。',
  tasks: '任务',
  team: '团队资料库',
  signIn: '登录',
  user: '账号',
  key: '账号访问密钥',
  signOut: '退出登录',
  create: '创建任务',
  titleField: '任务标题',
  file: '文档附件（.txt 或 .md）',
  review: '核对任务',
  confirm: '批准并提交',
  back: '返回',
  target: '上传到你的私有文件，并在服务端执行文档统计。',
  attachment: '附件',
  owner: '账号',
  bytes: '字节',
  history: '任务历史',
  refresh: '刷新',
  open: '查看结果',
  result: '任务结果',
  desktop: '仅限桌面',
  desktopHelp: '访问电脑工作区文件、启动本地应用或控制桌面，请在电脑上打开 DSH。',
  signInNeeded: '登录后可查看你的任务和共享文档。',
  expired: '登录已过期或访问已撤销，请重新登录以打开工作区。',
  offline: '连接已断开，请在恢复连接后核对已提交任务并继续操作。',
  unavailable: '服务暂不可用，请在恢复连接后刷新。',
  pending: '正在提交…',
  unknown: '提交结果尚未确认。请先刷新任务历史，再用相同附件重试。',
  rejected: '请求被拒绝，请检查附件、资源权限和工作节点容量。',
  invalid: '请选择符合大小限制的 UTF-8 TXT 或 Markdown 文件。',
  limit: '附件大小上限',
  ready: '已连接',
  empty: '暂无移动任务',
  queued: '排队中',
  starting: '正在启动',
  running: '运行中',
  settling: '正在收尾',
  succeeded: '已完成',
  cancelled: '已取消',
  reviewState: '待核对',
  shared: '共享文档',
  noShared: '暂无可访问文档',
  read: '打开文档',
  accessEnded: '该文档当前不可访问，请刷新资料库。',
  approved: '已提交',
  accept: '采用修订',
  reject: '拒绝修订',
  decision: '审核修订建议',
  author: '提出人',
  base: '基础版本',
  acceptDetail: '将以下正文发布为下一版本。',
  rejectDetail: '拒绝此建议并保留当前正文。',
  apply: '确认决定',
  suggestions: '修订建议',
  applied: '已保存审核决定',
  waiting: '正在核对访问权限…',
  libraryUnavailable: '团队资料库当前不可用，请联系工作区管理员。',
  selected: '所选文件',
  signedOut: '已退出登录',
  tryAgain: '登录失败，请核对账号和访问密钥。',
  document: '文档',
}
/** Render the read-only shell; authenticated content is loaded after session validation.
 * @param language UI language.
 * @param pollMs Configured worker refresh interval.
 * @param limit Worker upload limit in bytes.
 * @param metering Show account usage controls when job metering is enabled.
 * @returns Mobile workspace HTML.
 */
export function mobilePage(language: 'en' | 'zh', pollMs: number, limit: number, metering = false): string {
  const t = language === 'en' ? en : zh
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${t.title}</title><style>
:root{color-scheme:light dark;font:100%/1.55 system-ui,sans-serif;--paper:light-dark(#fff,#181b21);--ink:light-dark(#182735,#ecf1f4);--line:light-dark(#c5cdd2,#64717b);--accent:light-dark(#135b61,#9cd5d3);color:var(--ink);background:var(--paper)}
*{box-sizing:border-box}body{margin:0}main{max-width:46rem;margin:auto;padding:1rem max(1rem,env(safe-area-inset-right)) max(2rem,env(safe-area-inset-bottom)) max(1rem,env(safe-area-inset-left))}
h1,h2,h3{line-height:1.25;margin:.3em 0 .6em}h1{font-size:1.65rem}h2{font-size:1.25rem}h3{font-size:1.1rem}
p,li,dd,dt,pre{overflow-wrap:anywhere}section,aside{margin-top:1rem;border-top:1px solid var(--line);padding-top:1rem}
a{color:var(--accent)}nav,.actions{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}nav a,button{min-height:44px;display:inline-flex;align-items:center;padding:.5rem .8rem}
select,button,input{max-width:100%;font:inherit;border:1px solid var(--line);border-radius:.4rem;color:inherit;background:var(--paper)}
select{min-height:44px;padding:.45rem}#usage li{display:block;border-bottom:1px solid var(--line);padding-block:.4rem}#usage small{display:block}
button{justify-content:center;cursor:pointer;text-align:start;overflow-wrap:anywhere}button.primary{background:var(--accent);color:var(--paper);border-color:var(--accent)}
button:disabled{opacity:.6;cursor:default}input{font-size:max(16px,1rem);width:100%;min-height:44px;padding:.45rem .6rem}
label{display:grid;gap:.25rem;margin:.7rem 0}ul{padding:0;list-style:none}li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.3rem .65rem;align-items:center;margin:.6rem 0}
pre{white-space:pre-wrap;font:inherit}dl{margin:.7rem 0}dt{font-weight:600}dd{margin:0 0 .5rem}
#status{min-height:1.55em}#desktop-help{font-size:.95rem}#review,#decision{border-inline-start:3px solid var(--accent);padding-inline-start:.8rem}
:focus-visible{outline:3px solid Highlight;outline-offset:2px}[hidden]{display:none!important}@media(max-width:26rem){li{grid-template-columns:minmax(0,1fr)}li button{justify-self:start}}
</style></head><body><main><h1>${t.title}</h1><p id="status" role="status"></p>
<form id="login"><label>${t.user}<input name="user" required maxlength="64" autocomplete="username" autocapitalize="none"></label><label>${t.key}<input name="key" type="password" required autocomplete="current-password"></label><button type="submit" class="primary">${t.signIn}</button></form>
<div id="home" hidden><nav aria-label="${t.title}"><a id="tasks-link" href="#tasks">${t.tasks}</a><a id="library-link" href="#team">${t.team}</a>${metering ? `<a id="usage-link" href="#usage">${t.usage}</a>` : ''}<button id="refresh" type="button">${t.refresh}</button><button id="logout" type="button">${t.signOut}</button></nav>
<div id="tasks"><section><h2>${t.create}</h2><form id="task"><label>${t.titleField}<input name="title" required maxlength="200"></label><label>${t.file}<input name="file" required type="file" accept=".txt,.md,.markdown,text/plain,text/markdown"></label><p>${t.limit} · ${limit} ${t.bytes}</p><button type="submit">${t.review}</button></form>
<section id="review" hidden aria-labelledby="review-heading"><h3 id="review-heading" tabindex="-1">${t.review}</h3><p id="review-target">${t.target}</p><dl><dt>${t.owner}</dt><dd id="review-account"></dd><dt>${t.titleField}</dt><dd id="review-title"></dd><dt>${t.attachment}</dt><dd id="review-name"></dd><dt>${t.bytes}</dt><dd id="review-size"></dd></dl><div class="actions"><button id="cancel-review">${t.back}</button><button class="primary" id="confirm">${t.confirm}</button></div></section></section>
<section><h2>${t.history}</h2><ul id="history"></ul><section id="output" hidden><h3>${t.result}</h3><pre id="report"></pre></section></section></div>
<section id="team" hidden><h2>${t.team}</h2><ul id="library-files"></ul><article id="document" hidden><h3 id="document-name"></h3><pre id="document-text"></pre><section id="suggestions" hidden><h3>${t.suggestions}</h3><ul id="proposals"></ul></section><section id="decision" hidden><h3 tabindex="-1" id="decision-heading">${t.decision}</h3><p id="decision-action"></p><dl><dt>${t.document}</dt><dd id="decision-document"></dd><dt>${t.author}</dt><dd id="decision-by"></dd><dt>${t.base}</dt><dd id="decision-base"></dd></dl><pre id="decision-text"></pre><div class="actions"><button id="cancel-decision">${t.back}</button><button class="primary" id="confirm-decision">${t.apply}</button></div></section></article></section>
${metering ? `<section id="usage" hidden><h2>${t.usage}</h2><p id="unit-balance"></p><h3>${t.internalUnits}</h3><ul id="unit-entries"></ul><section id="payment-notices" hidden><h3>${t.payments}</h3><ul id="payment-items"></ul></section><label>${t.modelUsage}<select id="usage-session"></select></label><ul id="model-entries"></ul></section>` : ''}
<aside id="desktop-help"><h2>${t.desktop}</h2><p>${t.desktopHelp}</p></aside></div></main>
<script type="application/json" id="copy">${JSON.stringify({ t, pollMs, limit })}</script><script type="module" src="/mobile/client.mjs"></script></body></html>`
}
