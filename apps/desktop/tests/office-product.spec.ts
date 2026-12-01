import { expect, it, onTestFinished } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopProduct } from '../scripts/desktop-product.mjs'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { resolveDesktopAutoUpdateConfig, resolveDesktopUploadConfig } from '../scripts/desktop-auto-update-environment.mjs'
import { resolveDesktopPolicyEnvironment } from '../scripts/desktop-policy-environment.mjs'
import { desktopTargetBuildPaths } from '../scripts/desktop-build-paths.mjs'
import { createPluginProfile } from '../src/project-manager.ts'
import { transferOfficeData } from '../src/office-transfer.ts'
import { resolveDesktopLocale } from '../src/locale.ts'
import { readWindowPlacement, saveWindowPlacement } from '../src/window-placement.ts'

async function temporary() {
  const dir = await mkdtemp(join(tmpdir(), 'desktop-office-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const office = { DSH_DESKTOP_PRODUCT: 'office', DSH_DESKTOP_APP_ID: 'com.deepseek.harness', DSH_DESKTOP_AUTO_UPDATE_ENV: 'production' }

it('isolates Office install identity, updater, policy, and staging from Harness', () => {
  const cfg = createElectronBuilderConfig({ ...office, DSH_DESKTOP_UNSIGNED: '1' }, 'darwin', 'arm64')
  expect(cfg).toMatchObject({ appId: 'com.deepseek.harness.office', productName: 'DSH Office', publish: null,
    protocols: [{ schemes: ['dsh-office'] }], extraMetadata: { name: 'dsh-office-desktop' } })
  expect(desktopTargetBuildPaths('mac-arm64', office).root).not.toBe(desktopTargetBuildPaths('mac-arm64', {}).root)
  expect(() => desktopProduct({ DSH_DESKTOP_PRODUCT: 'typo' })).toThrow('DSH_DESKTOP_PRODUCT')
  expect(() => resolveDesktopAutoUpdateConfig(office, 'win32', 'x64')).toThrow('DSH_OFFICE_UPDATE_ORIGIN')
  const env = { ...office, DSH_OFFICE_UPDATE_ORIGIN: 'https://updates.example', DOWNLOAD_PROD_COS_BUCKET: 'upstream' }
  expect(resolveDesktopAutoUpdateConfig(env, 'win32', 'x64').publicUrl).toBe('https://updates.example/dsh-office/feeds/win-x64/')
  expect(() => resolveDesktopAutoUpdateConfig({ ...env, DSH_OFFICE_UPDATE_ORIGIN: 'https://download.deepseek.com' }, 'darwin', 'arm64')).toThrow()
  expect(() => resolveDesktopUploadConfig(env, 'darwin', 'arm64')).toThrow('DSH_OFFICE_COS_BUCKET')
  expect(() => resolveDesktopPolicyEnvironment({ ...env, DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://upstream.example' })).toThrow()
  expect(resolveDesktopPolicyEnvironment({ ...env, DSH_OFFICE_POLICY_ORIGIN: 'https://policy.example' }).origin).toBe('https://policy.example')
})

it('seeds Office once and respects a subsequent disable across restarts', async () => {
  const root = await temporary()
  createPluginProfile(root, true)
  const path = join(root, 'package.json')
  const profile = JSON.parse(await readFile(path, 'utf8')) as { dsh: { profile: { bundles: string[] } } }
  expect(profile.dsh.profile.bundles.at(-1)).toBe('@deepseek-ai/dsh-office-app')
  profile.dsh.profile.bundles.pop()
  await writeFile(path, JSON.stringify(profile))
  createPluginProfile(root, true)
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(profile)
  expect(resolveDesktopLocale('zh-CN', 'DSH Office').messages.aboutProduct).toBe('DSH Office')
})

it('restores visible window bounds and uses default placement when the display is gone', async () => {
  const root = await temporary()
  const bounds = { x: 400, y: 200, width: 900, height: 700 }
  saveWindowPlacement(root, bounds)
  expect(readWindowPlacement(root, [{ x: 0, y: 0, width: 1200, height: 800 }])).toEqual({ ...bounds, x: 300, y: 100 })
  expect(readWindowPlacement(root, [{ ...bounds, x: -1000 }])).toBeUndefined()
})

it('restores only selected settings, refuses corrupt data, and preserves existing files', async () => {
  const root = await temporary()
  const source = join(root, 'settings')
  await mkdir(source)
  await writeFile(join(source, 'keybindings.json'), '{"v":1}')
  await writeFile(join(source, 'unrelated'), 'private')
  const archive = await transferOfficeData('export', 'settings', source, root)
  const restored = await transferOfficeData('import', 'settings', archive, root)
  expect(await readFile(join(restored, 'keybindings.json'), 'utf8')).toBe('{"v":1}')
  await expect(readFile(join(restored, 'unrelated'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(transferOfficeData('import', 'sessions', archive, root)).rejects.toThrow()
  await writeFile(join(archive, 'files/keybindings.json'), 'damaged')
  await expect(transferOfficeData('import', 'settings', archive, root)).rejects.toThrow()
  expect(await readFile(join(source, 'keybindings.json'), 'utf8')).toBe('{"v":1}')
})

it('rejects nested destinations and linked workspace content', async () => {
  const root = await temporary()
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  await expect(transferOfficeData('export', 'workspace', workspace, workspace)).rejects.toThrow()
  await symlink(root, join(workspace, 'linked'), 'junction')
  await expect(transferOfficeData('export', 'workspace', workspace, root)).rejects.toThrow()
})
