/** Exercise device convergence through real browsers, an independent S3 server and Docker. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE || !process.env.DSH_TEST_WORKER_SOCKET || !process.env.DSH_TEST_WORKER_IMAGE)(
  'converges offline edits and runs cloud tasks while both registered devices are offline',
  async () => {
    const file = fileURLToPath(new URL('../../../../web/tests/workplace/sync-acceptance.mjs', import.meta.url))
    const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 195000 })
    expect(stdout).toContain('no worker for denied plan')
    process.stdout.write(stdout)
  },
  200000,
)
