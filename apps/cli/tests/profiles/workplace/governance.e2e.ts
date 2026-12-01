/** Organization policy is checked against independent identity, storage and worker services. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ready = ['DSH_TEST_OIDC_PROVIDER', 'DSH_TEST_RCLONE', 'DSH_TEST_WORKER_SOCKET', 'DSH_TEST_WORKER_IMAGE'].every(key => process.env[key])

it.skipIf(!ready)('enforces live organization policy and retains it across coordinated recovery', async () => {
  const file = fileURLToPath(new URL('../../../../web/tests/workplace/governance-acceptance.mjs', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 210_000 })
  expect(stdout).toContain('Stopped backup restored into a second profile home and object service')
}, 220_000)

it.skipIf(!process.env.DSH_TEST_RCLONE)('runs company administration and approved assistant access through the group console', async () => {
  const file = fileURLToPath(new URL('../../../../web/tests/workplace/group-console-acceptance.mjs', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 210_000 })
  expect(stdout).toContain('restoration from a stopped backup')
}, 220_000)
