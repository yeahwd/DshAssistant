/** Local account control over its provisioned Feishu assistant. */
const zh = {
  title: '远程助理',
  user: '组织账号',
  key: '账号访问密钥',
  login: '登录',
  logout: '退出',
  connection: '飞书私聊',
  expert: '文档处理专家', statistics: '文档统计', openItems: '未勾选任务行统计',
  scope: '聊天授权仅用于所选专家和原会话回复。设备操作和群发均已关闭。',
  file: '可发送 UTF-8 文本附件',
  text: '可发送文本消息',
  unavailable: '此账号尚未配置测试私聊',
  waiting: '等待绑定',
  bound: '已绑定',
  bind: '绑定私聊',
  unbind: '解除绑定',
  refresh: '刷新',
  tasks: '消息任务',
  empty: '尚无消息任务',
  pending: '已接收',
  running: '正在处理',
  sending: '正在回复',
  delivered: '已回复',
  review: '需要核对结果',
  denied: '授权已失效',
  failed: '操作未完成。刷新后核对状态',
  expired: '登录已失效，请重新登录',
}
const en: typeof zh = {
  title: 'Remote assistant',
  user: 'Workplace account',
  key: 'Account access key',
  login: 'Sign in',
  logout: 'Sign out',
  connection: 'Feishu direct chat',
  expert: 'Document expert', statistics: 'Document statistics', openItems: 'Open task line count',
  scope:
    'Chat access covers the selected document expert and replies in this chat. Device control and broadcasting are disabled.',
  file: 'UTF-8 text attachments enabled',
  text: 'Text messages enabled',
  unavailable: 'No test chat configured for this account',
  waiting: 'Awaiting binding',
  bound: 'Bound',
  bind: 'Bind chat',
  unbind: 'Unbind chat',
  refresh: 'Refresh',
  tasks: 'Message tasks',
  empty: 'No message tasks yet',
  pending: 'Received',
  running: 'Processing',
  sending: 'Sending reply',
  delivered: 'Reply delivered',
  review: 'Check delivery outcome',
  denied: 'Authorization ended',
  failed: 'Operation incomplete. Refresh to check its status.',
  expired: 'Session expired. Sign in again.',
}
/** Render sign-in and personal delivery status without including account data.
 * @param english Select English instead of Chinese.
 * @returns Public page shell.
 */
export function assistantPage(english: boolean): string {
  const t = english ? en : zh
  return `<!doctype html><html lang="${english ? 'en' : 'zh-CN'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title}</title><style>:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}*{box-sizing:border-box}body{margin:0}main{max-width:46rem;margin:0 auto;padding:clamp(1rem,4vw,3rem)}h1,h2{font-weight:500}section{border-top:1px solid GrayText;margin-block:1.5rem}label{display:block;margin-block:1rem}input,button{font:inherit;padding:.45rem .75rem;max-width:100%}input{display:block;width:24rem}button{cursor:pointer;margin:.2rem .5rem .2rem 0}li,#chat{overflow-wrap:anywhere}[hidden]{display:none}</style>
<main><h1>${t.title}</h1><p role="status" id="notice"></p><form id="login"><label>${t.user}<input name="user" autocomplete="username" required></label><label>${t.key}<input name="key" type="password" autocomplete="current-password" required></label><button>${t.login}</button></form>
<div id="home" hidden><button id="refresh">${t.refresh}</button><button id="logout">${t.logout}</button><section><h2>${t.connection}</h2><p id="chat"></p><p id="binding"></p><label>${t.expert}<select id="expert"></select></label><p id="input"></p><p>${t.scope}</p><button id="toggle"></button></section><section><h2>${t.tasks}</h2><ul id="tasks"></ul></section></div></main><script type="application/json" id="copy">${JSON.stringify(t)}</script><script src="/assistant/client.mjs" type="module"></script></html>`
}
