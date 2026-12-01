/** Exercise a built workplace server profile and a separate real, authenticated S3 server. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE)('keeps tenant objects consistent across interrupted transfers, restart and restored media', async () => {
  const file = fileURLToPath(new URL('./storage-acceptance.mjs', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 180_000 })
  expect(stdout).toContain('PASS restored paired media')
}, 190_000)
