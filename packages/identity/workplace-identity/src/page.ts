/** Script-free organization account forms, served only from the dedicated loopback origin. */
import type { Directory } from './access.ts'

/** English labels for workplace membership and policy actions. */
export const en = {
  find: 'Search audit records', actor: 'Acting account', all: 'All outcomes', result: 'Outcome', noEvents: 'No matching policy changes.',
  promote: 'Make administrator', demote: 'Make member', sso: 'Sign in with your organization', governance: 'Organization policy', connectors: 'Allowed connectors', models: 'Allowed models (provider and model per line)',
  help: 'Enter one route per line. An asterisk allows all routes. An empty list denies all routes.',
  jobs: 'Concurrent jobs (blank for unlimited)', days: 'Private object retention in days (blank to keep)', save: 'Save policy',
  applied: 'Applied', deniedPolicy: 'Denied', stale: 'Conflicting revision', revision: 'Revision',
  title: 'Organization account', login: 'Sign in', user: 'Account', key: 'Password or access key', org: 'Organization', members: 'Members', logout: 'Sign out',
  admin: 'Administrator', member: 'Member', revoke: 'Revoke access', restore: 'Restore access', download: 'Download roster',
  close: 'Close account', confirm: 'Type your account name to confirm closure', audit: 'Administration history',
  active: 'Active', revoked: 'Revoked', closed: 'Closed', done: 'Account closed', failed: 'Request refused', back: 'Return to sign in',
  conflict: 'The account status changed or this is the last active administrator.', invalid: 'Check the confirmation and try again.',
  denied: 'Your account does not have access to this operation.', expired: 'Sign in again to continue.', busy: 'Try again later.',
}
/** Chinese labels for workplace membership and policy actions. */
export const zh: Record<keyof typeof en, string> = {
  find: '查询审计记录', actor: '操作者账号', all: '全部结果', result: '操作结果', noEvents: '没有匹配的策略变更。',
  promote: '设为管理员', demote: '设为成员', sso: '使用组织账号登录', governance: '组织策略', connectors: '允许使用的连接器', models: '允许使用的模型（每行填写提供者和模型，以空格分隔）',
  help: '每行填写一项。星号允许全部，空列表禁止全部。', jobs: '并发任务上限（留空表示不限）', days: '私有对象保留天数（留空表示持续保留）',
  save: '保存策略', applied: '已应用', deniedPolicy: '已拒绝', stale: '版本冲突', revision: '版本',
  title: '组织账号', login: '登录', user: '账号', key: '密码或访问密钥', org: '所属组织', members: '成员', logout: '退出登录',
  admin: '管理员', member: '成员', revoke: '撤销访问', restore: '恢复访问', download: '下载成员名单', close: '注销账号',
  confirm: '输入本人账号名称以确认注销', audit: '管理记录', active: '有效', revoked: '已撤权', closed: '已注销', done: '账号已注销',
  failed: '请求未完成', back: '返回登录', conflict: '账号状态已变更，或该账号是最后一名有效管理员。', invalid: '请核对确认信息后重试。',
  denied: '此账号没有执行该操作的权限。', expired: '请重新登录后继续。', busy: '请稍后再试。',
}
type Copy = typeof zh

/** Escape text and double-quoted HTML attributes.
 * @param value Untrusted text.
 * @returns Safe HTML text.
 */
export function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function frame(language: string, copy: Copy, body: string): string {
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${copy.title}</title>
<style>:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}*{box-sizing:border-box}body{max-width:42rem;margin:auto;padding:clamp(1rem,5vw,3rem)}
h1,h2{line-height:1.2}h2{font-size:1.2rem;margin-top:2rem}label{display:grid;gap:.3rem;margin:.8rem 0}input,textarea,select,button{font:inherit;border:1px solid GrayText;border-radius:.4rem;padding:.45rem .7rem}
button{cursor:pointer}li{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap;border-bottom:1px solid GrayText;padding:.6rem 0}
ul{padding:0}p,li{overflow-wrap:anywhere}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid Highlight;outline-offset:2px}</style><main><h1>${copy.title}</h1>${body}</main></html>`
}

/** Render login, an authorized membership view, or a public result page.
 * @param language Requested interface language.
 * @param directory Live resource owner.
 * @param token Server-generated login handle kept in same-origin POST forms.
 * @param outcome Optional public result code.
 * @param sso Whether browser sign-in uses the corporate identity provider.
 * @param filter Optional administrator audit search.
 * @returns Self-contained HTML without scripts or external assets.
 */
export function page(language: string, directory: Directory, token?: string, outcome?: number, sso = false,
  filter?: { actor: string; result: string }): string {
  const copy = language === 'en' ? en : zh
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`
  const form = (path: string, fields: string, button: string) => `<form method="post" action="/${path}">${hidden('lang', language)}${fields}<button>${button}</button></form>`
  if (outcome !== undefined) {
    const reason = outcome === 200 ? copy.done : outcome === 400 ? copy.invalid : outcome === 401 ? copy.expired
      : outcome === 403 ? copy.denied : outcome === 409 ? copy.conflict : copy.busy
    return frame(language, copy, `<p role="status">${reason}</p><a href="/?lang=${language}">${copy.back}</a>`)
  }
  if (!token && sso) return frame(language, copy, `<a href="/sso">${copy.sso}</a>`)
  if (!token) {
    return frame(language, copy, form('login', `<label>${copy.user}<input required autocomplete="username" name="user"></label>
<label>${copy.key}<input type="password" required autocomplete="current-password" name="key"></label>`, copy.login))
  }
  const self = directory.self(token)
  const fields = hidden('session', token) + hidden('org', self.org)
  const members = directory.roster(token, self.org)
  const administrators = members.filter(row => row.role === 'admin' && row.status === 'active').length
  const roster = members.map((item) => {
    let action = ''
    if (self.role === 'admin' && item.user !== self.user && item.status !== 'closed') {
      const op = item.status === 'revoked' ? 'restore' : 'revoke'
      action = form(op, fields + hidden('target', item.user), copy[op])
    }
    if (self.role === 'admin' && directory.governed && item.status === 'active') {
      const op = item.role === 'admin' ? 'demote' : 'promote'
      if (op === 'promote' || administrators > 1) {
        action += form(op, fields + hidden('target', item.user), copy[op])
      }
    }
    return `<li><span>${escape(item.user)} · ${copy[item.role]} · ${copy[item.status]}</span>${action}</li>`
  }).join('')
  const matches = (actor: string, result: string) =>
    (!filter?.actor || filter.actor === actor) && (!filter?.result || filter.result === result)
  let audit = ''
  if (self.role === 'admin') {
    const rows = directory.audit(token, self.org).filter(r => matches(r.actor, 'applied')).map(item =>
      `<li>${escape(item.actor)} · ${copy[item.action]} · ${escape(item.subject)} · ${copy.applied} · ${escape(item.time)}</li>`)
    const options = [['', copy.all], ['applied', copy.applied], ['denied', copy.deniedPolicy], ['conflict', copy.stale]]
      .map(([value, label]) => `<option value="${value}"${filter?.result === value ? ' selected' : ''}>${label}</option>`).join('')
    const search = directory.governed ? form('audit-search', fields +
      `<label>${copy.actor}<input name="actor" value="${escape(filter?.actor ?? '')}"></label><label>${copy.result}<select name="result">${options}</select></label>`, copy.find) : ''
    audit = `<h2>${copy.audit}</h2>${search}<ul>${rows.join('')}</ul>`
  }
  let governance = ''
  if (self.role === 'admin' && directory.governed) {
    const { policy, history } = directory.administration(token, self.org)
    const routes = (key: 'connectors' | 'models') =>
      `<label>${copy[key]}<textarea name="${key}" rows="3">${escape(policy[key]?.join('\n') ?? '*')}</textarea></label>`
    const count = (key: 'maxActiveJobs' | 'retentionDays', label: string, min: number) =>
      `<label>${label}<input name="${key}" type="number" min="${min}" step="1" value="${policy[key] ?? ''}"></label>`
    const controls = fields + hidden('revision', String(policy.revision)) + routes('connectors') + routes('models')
      + count('maxActiveJobs', copy.jobs, 0) + count('retentionDays', copy.days, 1)
    const rows = history.filter(r => matches(r.actor, r.result)).reverse().map(r => `<li>${escape(r.actor)} · ${copy.revision} ${r.revision} · ${copy[r.result === 'denied' ? 'deniedPolicy' : r.result === 'conflict' ? 'stale' : 'applied']} · ${escape(r.time)}</li>`)
    governance = `<h2>${copy.governance}</h2><p>${copy.help}</p>${form('set-policy', controls, copy.save)}<ul>${rows.join('')}</ul>${filter && !rows.length ? `<p>${copy.noEvents}</p>` : ''}`
  }
  return frame(language, copy, `<p>${copy.user} · ${escape(self.user)}<br>${copy.org} · ${escape(self.org)}</p>${form('logout',fields,copy.logout)}
<h2>${copy.members}</h2><ul>${roster}</ul>${form('download',fields,copy.download)}${audit}${governance}<h2>${copy.close}</h2>
${form('close',fields + hidden('target',self.user) + `<label>${copy.confirm}<input required name="confirm" autocomplete="off"></label>`,copy.close)}`)
}
