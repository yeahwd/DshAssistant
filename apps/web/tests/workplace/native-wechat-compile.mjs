/** Compile the shipped Mini Program page and render its template with WeChat's compiler output. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const compiler = createRequire(import.meta.url)(process.env.DSH_TEST_WEIXIN_COMPILER)
const root = fileURLToPath(new URL('../../../mobile/wechat/', import.meta.url))
const template = compiler.wxmlToJs(root), css = compiler.wxssToJs(root)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const rendered = await page.evaluate(({ template, css }) => {
    const render = new Function('global', template)({})('pages/workspace/index.wxml')
    new Function('global', css)({})('')
    const data = { signedIn: true, account: 'north / sam', jobs: [{ id: 'id', title: 'Task A', stoppable: true }],
      files: [{ id: 'file', name: 'Notes.md' }], t: { cancel: 'Stop task', read: 'Read file' } }
    return { tree: JSON.stringify(render(data)), css: document.querySelectorAll('style').length }
  }, { template, css })
  for (const value of ['north / sam','Task A','Notes.md','Stop task','Read file']) assert.ok(rendered.tree.includes(value), value)
  assert.ok(rendered.css > 0)
  console.log('PASS WeChat WXML and WXSS compile; Chromium evaluated the compiled template for membership, task, file and remote stop')
} finally {
  await browser.close()
}
