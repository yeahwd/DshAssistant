/** Compare worker usage with the original job, model receipt and account view. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ready = ['DSH_TEST_WORKER_SOCKET', 'DSH_TEST_WORKER_IMAGE', 'DSH_TEST_RCLONE'].every(key => process.env[key])

it.skipIf(!ready)('reconciles measured units and restores returned credits after restart', async () => {
  const file = fileURLToPath(new URL('../../../../web/tests/workplace/metering-acceptance.mjs', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 180_000 })
  expect(stdout).toContain('PASS Restart preserves the refund')
  expect(stdout).toContain('PASS Stopped recovery copy preserves statements')
}, 200_000)
