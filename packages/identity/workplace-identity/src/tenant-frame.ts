/** Shared page tabs and drawers over existing authorized console forms. */
import { escape as e } from './page.ts'

/** Localized chrome for the company console. */
export const tenantFrameZh = {
  manual: '使用手册',
  privateExtension: '私有部署扩展',
  cancel: '取消',
  close: '关闭',
  modelList: '模型列表',
  modelPolicy: '模型策略',
  effectivePolicy: '生效策略',
  edit: '编辑',
  skip: '跳到页面内容',
}

/** English labels with the same keys as the Chinese console chrome. */
export const tenantFrameEn: Record<keyof typeof tenantFrameZh, string> = {
  manual: 'User manual',
  privateExtension: 'Private deployment extension',
  cancel: 'Cancel',
  close: 'Close',
  modelList: 'Model list',
  modelPolicy: 'Model policies',
  effectivePolicy: 'Effective policy',
  edit: 'Edit',
  skip: 'Skip to page content',
}

/** Render local tabs; without scripting, every panel remains readable.
 * @param label Localized name for the tab group.
 * @param panels Stable page-local ids, localized titles and trusted rendered content.
 * @returns One tab group with initially visible sections.
 */
export function tenantTabs(label: string, panels: readonly { id: string; title: string; content: string }[]): string {
  return '<section class="panel tenant-tabbed" data-tenant-tabs><div class="tenant-tabs" role="tablist" aria-label="' +
    e(label) + '">' + panels.map(({ id, title }) =>
    '<button type="button" role="tab" id="tab-' + e(id) + '" aria-controls="' + e(id) + '">' + e(title) + '</button>',
  ).join('') + '</div>' + panels.map(({ id, title, content }) =>
    '<section id="' + e(id) + '" role="tabpanel" aria-labelledby="tab-' + e(id) + '" tabindex="0"><h2 class="tenant-tab-fallback">' + e(title) + '</h2>' + content + '</section>',
  ).join('') + '</section>'
}

/** Render a progressively enhanced editor using a native modal drawer.
 * @param id Page-local editor id.
 * @param title Localized drawer title.
 * @param body Existing authorized forms and explanatory content.
 * @param copy Localized close and cancel labels.
 * @param trigger Short localized trigger label, defaulting to the title.
 * @returns Inline disclosure enhanced into a drawer by the shared console script.
 */
export function tenantDrawer(id: string, title: string, body: string, copy: typeof tenantFrameEn, trigger = title): string {
  return '<details class="tenant-editor" data-tenant-editor><summary>' + e(trigger) + '</summary><div data-editor-body>' +
    '<dialog class="tenant-drawer" id="' + e(id) + '" aria-labelledby="' + e(id) + '-title"><header><h2 id="' + e(id) + '-title">' + e(title) +
    '</h2><button type="button" data-drawer-close aria-label="' + e(copy.close) + '">×</button></header><div class="tenant-drawer-body">' + body +
    '</div><footer><button type="button" data-drawer-close>' + e(copy.cancel) + '</button></footer></dialog></div></details>'
}
