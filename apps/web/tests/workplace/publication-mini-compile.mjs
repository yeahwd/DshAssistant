/** Verify the downloaded sample project with the operator-installed official Weixin template and stylesheet compilers. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const archive = resolve(process.argv[2]),
  run = promisify(execFile)
const module = createRequire(import.meta.url)
const compiler = module(process.env.DSH_TEST_WEIXIN_COMPILER)
const dir = await mkdtemp(join(tmpdir(), 'weixin-build-'))
let browser
try {
  const files = (await run('unzip', ['-Z1', archive])).stdout.trim().split('\n').sort()
  assert.deepEqual(files, [
    'app.js',
    'app.json',
    'pages/index/index.js',
    'pages/index/index.json',
    'pages/index/index.wxml',
    'pages/index/index.wxss',
    'project.config.json',
  ])
  await run('unzip', ['-q', archive, '-d', dir])
  const project = JSON.parse(await readFile(join(dir, 'project.config.json'), 'utf8'))
  const app = JSON.parse(await readFile(join(dir, 'app.json'), 'utf8'))
  assert.equal(project.appid, 'touristappid')
  assert.deepEqual(app.pages, ['pages/index/index'])
  assert.equal(app.window.navigationBarTitleText, '工时指南')
  const script = await readFile(join(dir, 'pages/index/index.js'), 'utf8')
  assert.equal(script, 'Page({ data: {"title":"工时指南","body":"记录本周工时。"} })\n')
  const template = compiler.wxmlToJs(dir),
    stylesheet = compiler.wxssToJs(dir)
  browser = await chromium.launch()
  const page = await browser.newPage()
  const result = await page.evaluate(
    ({ template, stylesheet, script }) => {
      let content
      new Function('Page', script)((record) => {
        content = record.data
      })
      const tree = new Function('global', template)({})('pages/index/index.wxml')(content)
      const style = new Function('global', stylesheet)({})('pages/index/index.wxss')
      style('')
      return {
        tree: JSON.stringify(tree),
        style: [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n'),
      }
    },
    { template, stylesheet, script },
  )
  assert.ok(result.tree.includes('工时指南') && result.tree.includes('记录本周工时。'))
  assert.match(result.style, /font-weight:\s*bold/u)
  console.log(
    'PASS downloaded native project, guest AppID, page registration, WXML title/body render and compiled WXSS style',
  )
  console.log('miniprogram-compiler ' + module(join(process.env.DSH_TEST_WEIXIN_COMPILER, 'package.json')).version)
} finally {
  try {
    await browser?.close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
