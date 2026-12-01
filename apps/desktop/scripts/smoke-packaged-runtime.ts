/** Validate the assembled application, including native Office conversion outside ASAR. */
import { readAsar } from 'app-builder-lib/out/asar/asar.js'
import { desktopProduct } from './desktop-product.mjs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const productName = desktopProduct(process.env).name
const windows = target === 'win-x64'
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
const application = windows ? join(artifacts, 'win-unpacked')
  : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', `${productName}.app`, 'Contents')
const resources = join(application, windows ? 'resources' : 'Resources')
const executable = windows ? join(application, `${productName}.exe`) : join(application, 'MacOS', productName)
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(application)
if (desktopProduct(process.env).office) {
  const archive = await readAsar(join(resources, 'app.asar'))
  for (const path of ['lib/preload-platform-account.cjs', 'lib/preload-welcome.cjs', 'lib/main.js',
    'dsh/node_modules/@deepseek-ai/dsh-deepseek-account-platform', 'dsh/node_modules/@deepseek-ai/dsh-api-account-controller',
    'dsh/node_modules/@deepseek-ai/dsh-client-ui-settings-account', 'dsh/node_modules/@deepseek-ai/dsh-llm-deepseek-account',
    'dsh/node_modules/@deepseek-ai/dsh-client-product-analytics']) {
    if (archive.getFile(path, false)) throw new Error(`Office archive ships a public account component: ${path}`)
  }
  for (const path of ['lib/office-main.js', 'lib/preload-office-login.cjs', 'lib/preload-office-app.cjs', 'lib/welcome/welcome.js']) {
    if (!archive.getFile(path, false)) throw new Error(`Missing Office component: ${path}`)
  }
  const appBridge = (await archive.readFile('lib/preload-office-app.cjs')).toString('utf8')
  const loginBridge = (await archive.readFile('lib/preload-office-login.cjs')).toString('utf8')
  if (!appBridge.includes('dshOfficeAccount') || appBridge.includes('dshPlatform') || appBridge.includes('dshOnboarding')
    || !loginBridge.includes('dshOfficeLogin') || loginBridge.includes('dshWelcome')) {
    throw new Error('Office windows require private account bridges only')
  }
}
await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
