/** Mobile Web touch emulation against the shipped workplace profile, private object storage and Docker. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it.skipIf(
  !process.env.DSH_TEST_MOBILE_WEB ||
    !process.env.DSH_TEST_RCLONE ||
    !process.env.DSH_TEST_WORKER_SOCKET ||
    !process.env.DSH_TEST_WORKER_IMAGE,
)(
  'confirms a file task, receives its result and reviews an authorized document over HTTPS',
  async () => {
    const script = fileURLToPath(new URL('../../../../web/tests/workplace/mobile-acceptance.mjs', import.meta.url))
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 170000 })
    expect(stdout).toContain('PASS expired login cleared protected results')
    process.stdout.write(stdout)
  },
  180000,
)
