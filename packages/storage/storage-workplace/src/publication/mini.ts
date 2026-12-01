/** Build an importable native Weixin information page without embedding account credentials. */
import { strToU8, zipSync } from 'fflate'
import { z } from 'zod'

/** A small generated application for offline viewing in Weixin Developer Tools. */
export const miniContent = z
  .object({
    title: z.string().trim().min(1).max(32),
    body: z.string().trim().min(1).max(4096),
  })
  .strict()
/** Package the native page for local import. Weixin owns developer identity, upload and release.
 * @param content Owner-reviewed display text.
 * @returns Project ZIP with native page files and the guest development AppID.
 */
export function miniProject(content: z.infer<typeof miniContent>): Uint8Array {
  const files: Record<string, string> = {
    'project.config.json': JSON.stringify({
      appid: 'touristappid',
      compileType: 'miniprogram',
      projectname: 'workplace-page',
      miniprogramRoot: './',
    }),
    'app.json': JSON.stringify({ pages: ['pages/index/index'], window: { navigationBarTitleText: content.title } }),
    'app.js': 'App({})\n',
    'pages/index/index.json': '{}\n',
    'pages/index/index.js': 'Page({ data: ' + JSON.stringify(content) + ' })\n',
    'pages/index/index.wxml':
      '<view class="card"><text class="title">{{title}}</text><text selectable>{{body}}</text></view>\n',
    'pages/index/index.wxss': '.card{padding:40rpx}.title{display:block;font-weight:bold;margin-bottom:24rpx}\n',
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, value]) => [path, strToU8(value)])), { mtime: new Date(2000, 0, 1) })
}
