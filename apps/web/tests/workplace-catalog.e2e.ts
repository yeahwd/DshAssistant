/** Display an operator-published catalog through the shipped Discover and installation controls. */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-plugin-market'
import { launchWebScaffold } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

it.skipIf(!process.env.DSH_TEST_CATALOG_URL)(
  'requires local confirmation and identifies versions incompatible with the running DSH',
  async () => {
    const origin = process.env.DSH_TEST_CATALOG_URL
    if (!origin) throw new Error('Missing test catalog URL')
    const scaffold = await launchWebScaffold({
      extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
      profile: { packages: [], bundles: ['@deepseek-ai/dsh-experimental-plugin-market-bundle'] },
    })
    try {
      await scaffold.ctx.pluginMarket.setIndexes([origin + '/catalog/index.json'])
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage({
          locale: ZH_BROWSER_LOCALE,
          reducedMotion: 'reduce',
          viewport: { width: 1280, height: 900 },
        })
        const capture = async (name: string) => {
          if (process.env.DSH_TEST_CATALOG_EVIDENCE)
            await page.screenshot({
              animations: 'disabled',
              path: join(process.env.DSH_TEST_CATALOG_EVIDENCE, name + '.png'),
            })
        }
        const manifest = join(scaffold.harnessHome, 'profiles/scaffold/package.json')
        const before = await readFile(manifest, 'utf8')
        await page.goto(scaffold.authenticatedUrl)
        await page.getByRole('button', { name: '插件', exact: true }).click()
        await page.getByRole('tab', { name: '发现', exact: true }).click()
        const skill = page.locator('[data-market-entry="@workplace/skill"]')
        await skill.waitFor()
        await capture('catalog')
        await skill.getByRole('button', { name: '安装 Catalog skill', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByText(origin + '/catalog/registry/', { exact: true }).waitFor()
        await dialog.getByText('1.1.0', { exact: true }).waitFor()
        await capture('confirmation')
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        expect(await readFile(manifest, 'utf8')).toBe(before)
        await page
          .locator('[data-market-entry="@workplace/template"] button')
          .filter({ hasText: 'Catalog template' })
          .first()
          .click()
        await page
          .getByText(/不兼容.*999/u)
          .first()
          .waitFor()
        await capture('incompatible')
        expect(await readFile(manifest, 'utf8')).toBe(before)
        await page.locator('[data-market-detail] button').first().click()
        await skill.getByRole('button', { name: '安装 Catalog skill', exact: true }).click()
        await dialog.getByRole('button', { name: '安装', exact: true }).click()
        const installed = join(scaffold.harnessHome, 'profiles/scaffold/node_modules/@workplace/skill/package.json')
        await expect
          .poll(
            async () => {
              try {
                const installedManifest = JSON.parse(await readFile(installed, 'utf8')) as { version: string }
                return installedManifest.version
              } catch (_missing) {
                return await page
                  .getByRole('dialog')
                  .innerText()
                  .catch(() => 'Waiting for installed manifest')
              }
            },
            { timeout: 30000 },
          )
          .toBe('1.1.0')
        const enable = dialog.getByRole('button', { name: '立即启用', exact: true })
        await enable.waitFor()
        const saved = JSON.parse(await readFile(manifest, 'utf8')) as { dsh: { profile: { bundles: string[] } } }
        expect(saved.dsh.profile.bundles).not.toContain('@workplace/skill')
        await capture('installed')
        await enable.click()
        await expect
          .poll(async () => {
            const state = JSON.parse(await readFile(manifest, 'utf8')) as { dsh: { profile: { bundles: string[] } } }
            return state.dsh.profile.bundles.includes('@workplace/skill')
          })
          .toBe(true)
      } finally {
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  },
  90000,
)
