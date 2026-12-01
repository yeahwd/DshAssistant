/** Locale-owned copy for the private workplace sync client. */
const en = {
  title: 'Device sync',
  account: 'Account',
  key: 'Account access key',
  device: 'Device name',
  enroll: 'Register this device',
  records: 'Synced items',
  kind: 'Item type',
  session: 'Conversation',
  expert: 'Expert',
  plan: 'Cloud document task',
  name: 'Title',
  content: 'Content',
  at: 'Run at (local time)',
  every: 'Repeat interval in seconds (0 for once)',
  save: 'Save changes',
  new: 'New item',
  remove: 'Delete item',
  refresh: 'Sync now',
  devices: 'Registered devices',
  revoke: 'Revoke',
  results: 'Cloud runs',
  result: 'Open result',
  online: 'Up to date',
  offline: 'Offline · edits stay on this device',
  conflict: 'Another device changed this item. Review both versions.',
  keep: 'Use my edit',
  discard: 'Use server version',
  denied: 'Device access ended. Sign in to register again.',
  invalid: 'Check the fields and execution time.',
  error: 'Could not sync. Retry when the server is available.',
  empty: 'No items yet',
  pending: 'Pending',
  running: 'Running',
  succeeded: 'Completed',
  review: 'Needs review',
  cancelled: 'Cancelled',
  cloud: 'Runs on the server',
  revoked: 'Access denied',
  close: 'Close result',
  latest: 'Server version',
  draft: 'Your edit',
  opening: 'Connecting',
  retry: 'Refresh notifications',
  user: 'User',
  assistant: 'Assistant',
  role: 'Speaker',
  messages: 'Append message',
  logout: 'Forget this device',
  deletion: 'Deleted',
  localFile: 'Read a local Session log or expert record',
  imported: 'Review the text before saving it to your account.',
  invalidFile: 'Select a Session JSONL file or a saved expert JSON record with readable text.',
  unsent: 'Waiting to sync',
  needsReview: 'An edit needs review',
  noOfflinePage: 'Keep this page open to edit offline.',
}
const zh: typeof en = {
  title: '设备同步',
  account: '账号',
  key: '账号访问密钥',
  device: '设备名称',
  enroll: '注册此设备',
  records: '同步内容',
  kind: '内容类型',
  session: '会话',
  expert: '专家',
  plan: '云端文档任务',
  name: '标题',
  content: '内容',
  at: '运行时间（本地时间）',
  every: '重复间隔秒数（0 为仅一次）',
  save: '保存修改',
  new: '新建内容',
  remove: '删除内容',
  refresh: '立即同步',
  devices: '已注册设备',
  revoke: '撤销',
  results: '云端运行记录',
  result: '打开结果',
  online: '已同步',
  offline: '离线，修改保存在本设备',
  conflict: '其他设备已修改此项，请核对两个版本。',
  keep: '采用我的修改',
  discard: '采用服务端版本',
  denied: '此设备的访问已失效，请重新登录并注册。',
  invalid: '请检查输入内容及运行时间。',
  error: '同步失败，请在服务恢复后重试。',
  empty: '暂无内容',
  pending: '待执行',
  running: '运行中',
  succeeded: '已完成',
  review: '待核对',
  cancelled: '已取消',
  cloud: '在服务端运行',
  revoked: '访问已撤销',
  close: '关闭结果',
  latest: '服务端版本',
  draft: '本机修改',
  opening: '正在连接',
  retry: '刷新通知',
  user: '用户',
  assistant: '助手',
  role: '发言者',
  messages: '追加消息',
  logout: '移除此设备',
  deletion: '已删除',
  localFile: '读取本地会话日志或专家记录',
  imported: '保存到账号前，请核对下方文字。',
  invalidFile: '请选择含有可读文字的会话 JSONL 或专家 JSON 记录。',
  unsent: '待同步',
  needsReview: '有一项修改需要核对',
  noOfflinePage: '离线编辑期间请保持页面打开。',
}
/** Render a device enrollment and synchronization page.
 * @param language Preferred language.
 * @param pollMs Online refresh interval.
 * @returns Static document with localized labels and a same-origin module.
 */
export function syncPage(language: string, pollMs: number): string {
  const t = language === 'en' ? en : zh
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title}</title><style>
:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}*{box-sizing:border-box}main{max-width:50rem;margin:auto;padding:clamp(1rem,4vw,2rem)}
h1,h2{font-weight:500;line-height:1.2}h1{margin-top:0}section{margin:1.3rem 0;border-top:1px solid GrayText;padding-top:.65rem}
label{display:grid;gap:.25rem;margin:.7rem 0}input,button,select,textarea{color:inherit;background:Canvas;font:inherit;padding:.45rem .65rem;border-radius:.35rem;border:1px solid GrayText;max-width:100%}
button,a{cursor:pointer}button:disabled{opacity:.55}button{margin:.2rem .25rem .2rem 0}ul{padding-left:0;list-style:none}li,pre{overflow-wrap:anywhere;white-space:pre-wrap}
li{padding:.35rem 0}textarea{width:100%}a{margin-inline-start:.65rem}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid Highlight}
</style><main><h1>${t.title}</h1><p id="status" role="status"></p><span id="shell-status"></span>
<form id="login"><label>${t.account}<input name="user" required autocomplete="username"></label><label>${t.key}<input name="key" type="password" required autocomplete="off"></label>
<label>${t.device}<input name="name" maxlength="200" required></label><button>${t.enroll}</button></form>
<div id="home" hidden><button id="refresh">${t.refresh}</button><section><h2>${t.records}</h2><ul id="items"></ul><button id="new">${t.new}</button>
<form id="editor" hidden><label>${t.kind}<select name="kind"><option value="session">${t.session}</option><option value="expert">${t.expert}</option><option value="plan">${t.plan}</option></select></label>
<label id="local-file">${t.localFile}<input name="file" type="file" accept=".jsonl,.json"></label><p id="import-state" role="status"></p><label>${t.name}<input name="title" required maxlength="200"></label><div id="conversation"><pre id="transcript"></pre><label>${t.role}<select name="role"><option value="user">${t.user}</option><option value="assistant">${t.assistant}</option></select></label></div><label><span id="content-label">${t.content}</span><textarea name="content" required rows="4"></textarea></label>
<div id="timing" hidden><p>${t.cloud}</p><label>${t.at}<input type="datetime-local" name="at" step="1"></label><label>${t.every}<input type="number" name="every" min="0" value="0"></label></div>
<button>${t.save}</button><button type="button" id="remove">${t.remove}</button></form><div id="conflicts"></div></section>
<section><h2>${t.results}</h2><button id="retry">${t.retry}</button><ul id="runs"></ul><pre id="output" role="status"></pre></section>
<section><h2>${t.devices}</h2><ul id="devices"></ul></section></div></main>
<script id="copy" type="application/json">${JSON.stringify({ t, pollMs })}</script><script type="module" src="/client.mjs"></script></html>`
}
