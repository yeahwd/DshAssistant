/** Local release qualification with installed browsers and a call-free Office profile. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace } from './support.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
const evidence = fileURLToPath(new URL('../../../docs/scratch/workbuddy/evidence/s23', import.meta.url))

it.skipIf(process.env.DSH_OFFICE_LOCAL_BROWSERS !== '1')('opens an Office document template in installed Edge and Safari', async () => {
  const host = await launchWebScaffold({
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')],
    replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)),
    replayProvidersOnly: true,
  })
  try {
    const edge = await chromium.launch({ channel: 'msedge' })
    try {
      const page = await edge.newPage({ locale: 'en-US' })
      await page.goto(host.authenticatedUrl)
      await connectFreshWorkspace(page, host.workspaceCwd)
      await page.getByRole('button', { name: 'Create a document', exact: true }).click()
      await expect.poll(() => page.locator('[data-composer-input]').first().textContent()).toContain('[topic]')
      await writeFile(join(evidence, 'edge.json'), JSON.stringify({ browser: 'Microsoft Edge', version: edge.version(),
        workspaceTemplateInComposer: true, scope: 'Local Office Web profile; no model submission' }, null, 2) + '\n')
    } finally { await edge.close() }
    const driver = spawn('/usr/bin/python3', [join(evidence, 'safari-office.py')], { stdio: ['pipe', 'ignore', 'inherit'] })
    const exit = once(driver, 'exit')
    driver.stdin.end(JSON.stringify([host.authenticatedUrl, join(host.workspaceCwd, 'workspace'), join(evidence, 'safari.json')]))
    expect((await exit)[0]).toBe(0)
  } finally { await host.close() }
})
