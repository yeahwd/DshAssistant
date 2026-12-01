/** Trusted release-management UI in the operator's language. */
const zh = {
  title: '应用发布',
  user: '组织账号',
  key: '账号访问密钥',
  login: '登录',
  logout: '退出',
  refresh: '刷新',
  select: '网站',
  newSite: '新建网站',
  empty: '还没有网站。选择一个 HTML 文件来保存首版。',
  name: '网站名称',
  existing: '已有 HTML 对象编号',
  choose: '选择 HTML 文件，或填写已有对象编号。',
  source: '单文件 HTML',
  stage: '保存草稿',
  version: '选择版本',
  preview: '准备预览',
  openPreview: '打开限时预览',
  publish: '发布所选版本',
  update: '更新到所选版本',
  rollback: '回滚到所选版本',
  withdraw: '下线网站',
  live: '访问已发布版本',
  draft: '尚未发布',
  online: '当前发布版本',
  scope: '页面仅使用文件内的脚本、样式和数据。',
  versionName: '版本',
  loopback: '本机托管，链接仅在这台设备上可用。',
  https: '已配置独立 HTTPS 托管域名。',
  unavailable: '仅可预览。发布需要配置托管目标。',
  confirm: '确认更改',
  cancel: '取消',
  publishConfirm: '将所选版本开放给持有链接的访客。',
  withdrawConfirm: '下线后，原链接将停止提供页面。',
  mini: '微信小程序',
  miniInfo: '导出原生项目后可导入微信开发者工具。上传和审核需要获授权的小程序账号。',
  saveMini: '保存项目版本', versionsMini: '已保存的项目版本', downloadMini: '下载所选版本',
  miniTitle: '小程序标题',
  body: '页面正文',
  export: '下载小程序工程',
  ready: '草稿已保存',
  done: '更改已保存',
  busy: '处理中…',
  conflict: '版本已变化，请刷新并重新选择。',
  failed: '操作未完成，请刷新并核对版本。',
  denied: '请使用有效的组织账号重新登录。',
  invalid: '请选择有效的 UTF-8 HTML 文件。',
  back: '返回',
  previewReady: '预览已就绪',
}
const en: typeof zh = {
  title: 'App publishing',
  user: 'Workplace account',
  key: 'Account access key',
  login: 'Sign in',
  logout: 'Sign out',
  refresh: 'Refresh',
  select: 'Website',
  newSite: 'New website',
  empty: 'No websites yet. Choose an HTML file to save the first version.',
  name: 'Website name',
  existing: 'Existing HTML object ID',
  choose: 'Choose an HTML file or enter its object ID.',
  source: 'Single HTML file',
  stage: 'Save draft',
  version: 'Select version',
  preview: 'Prepare preview',
  openPreview: 'Open temporary preview',
  publish: 'Publish selected version',
  update: 'Update to selected version',
  rollback: 'Roll back to selected version',
  withdraw: 'Take website offline',
  live: 'Open published version',
  draft: 'Unpublished',
  online: 'Published version',
  scope: 'Pages use only their bundled scripts, styles and data.',
  versionName: 'Version',
  loopback: 'Local hosting. The link works on this device.',
  https: 'A dedicated HTTPS hosting domain is configured.',
  unavailable: 'Preview only. Configure a hosting target to publish.',
  confirm: 'Confirm change',
  cancel: 'Cancel',
  publishConfirm: 'Make the selected version available to anyone with the link.',
  withdrawConfirm: 'The current link will stop serving this page.',
  mini: 'Weixin mini program',
  miniInfo:
    'Import the downloaded native project into Weixin Developer Tools. Upload and review require an authorized mini program account.',
  saveMini: 'Save project version', versionsMini: 'Saved project versions', downloadMini: 'Download selected version',
  miniTitle: 'Mini program title',
  body: 'Page text',
  export: 'Download mini program project',
  ready: 'Draft saved',
  done: 'Change saved',
  busy: 'Working…',
  conflict: 'The version changed. Refresh and select again.',
  failed: 'Operation incomplete. Refresh to check the version.',
  denied: 'Sign in again with a valid workplace account.',
  invalid: 'Choose a valid UTF-8 HTML file.',
  back: 'Back',
  previewReady: 'Preview ready',
}
/** Render only trusted labels. Data and generated HTML are retrieved on separate origins.
 * @param english Select the English dictionary.
 * @returns Localized management document.
 */
export function publicationPage(english: boolean): string {
  const t = english ? en : zh
  return `<!doctype html><html lang="${english ? 'en' : 'zh-CN'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title}</title><style>
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;color:light-dark(#1c2934,#e7edf2);background:light-dark(#f5f7f8,#172027)}
*{box-sizing:border-box}body{margin:0}main{max-width:48rem;margin:auto;padding:clamp(1rem,4vw,2.5rem)}h1{letter-spacing:-.04em;margin:.5rem 0 1rem}
section,details,form#login,dialog{background:light-dark(white,#212d36);border:1px solid light-dark(#c9d2d7,#53616a);border-radius:.75rem;padding:1.2rem;margin:1rem 0}
label{display:block;margin:.7rem 0}input,select,textarea,button,a{font:inherit}input,select,textarea{display:block;width:100%;padding:.5rem;min-width:0}
button,summary,a{cursor:pointer}button{min-height:2.65rem;margin:.25rem .25rem .25rem 0;padding:.45rem .85rem;border-radius:.4rem;border:1px solid GrayText}
button.primary{background:light-dark(#18525c,#95d1d9);color:light-dark(white,#10282c);border-color:transparent}
a{display:inline-block;padding:.4rem .2rem;overflow-wrap:anywhere}p{margin:.55rem 0}#notice{min-height:1.5em}dialog{position:fixed;max-width:min(90vw,28rem);margin:auto}
button:disabled{background:transparent;color:GrayText;border-color:GrayText;cursor:default;opacity:.65}
:focus-visible{outline:3px solid light-dark(#08637a,#9ce3ee);outline-offset:2px}[hidden]{display:none}
</style><main><h1>${t.title}</h1><form id="login"><label>${t.user}<input name="user" autocomplete="username" required></label><label>${t.key}<input name="key" type="password" autocomplete="current-password" required></label><button class="primary">${t.login}</button></form>
<p id="notice" role="status" aria-live="polite"></p><div id="manage" hidden><button id="refresh">${t.refresh}</button><button id="logout">${t.logout}</button>
<section><p id="mode"></p><p>${t.scope}</p><p id="empty">${t.empty}</p><label>${t.select}<select id="site"></select></label>
<form id="stage"><label>${t.name}<input name="title" maxlength="120" required></label><label>${t.source}<input type="file" name="file" accept=".html,.htm"></label><label>${t.existing}<input name="existing" maxlength="36"></label><button class="primary">${t.stage}</button></form></section>
<section id="releases" hidden><p id="state"></p><label>${t.version}<select id="version"></select></label><button id="preview">${t.preview}</button><a hidden id="draftLink" rel="noopener noreferrer" target="_blank">${t.openPreview}</a>
<div><button id="publish" class="primary"></button><button id="withdraw">${t.withdraw}</button></div><a hidden id="live" rel="noopener noreferrer" target="_blank">${t.live}</a></section>
<details><summary>${t.mini}</summary><p>${t.miniInfo}</p><form id="mini"><label>${t.miniTitle}<input name="title" maxlength="32" required></label><label>${t.body}<textarea name="body" maxlength="4096" required></textarea></label><button>${t.export}</button><button type="button" id="saveMini">${t.saveMini}</button></form><label>${t.versionsMini}<select id="miniVersions"></select></label><button id="downloadMini">${t.downloadMini}</button></details>
</div><dialog id="confirm"><h2 id="heading"></h2><p id="question"></p><button id="cancel" autofocus>${t.cancel}</button><button class="primary" id="yes">${t.confirm}</button></dialog></main>
<script id="copy" type="application/json">${JSON.stringify(t)}</script><script type="module" src="/publication/client.mjs"></script></html>`
}
