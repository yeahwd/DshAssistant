/** A standalone product consumer installs exact versions from the workplace registry. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE)(
  'distributes reviewed bundles and persists withdrawal across a restart',
  async () => {
    const script = fileURLToPath(new URL('./catalog-acceptance.mjs', import.meta.url))
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 125000 })
    expect(stdout).toContain('PASS restart preserves decisions')
  },
  135000,
)
