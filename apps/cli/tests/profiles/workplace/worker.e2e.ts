/** Exercise the installed workplace profile with real provider processes and private test data. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { it, expect } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE || !process.env.DSH_TEST_WORKER_SOCKET || !process.env.DSH_TEST_WORKER_IMAGE)(
  'reconciles completed, cancelled, killed and restarted workers on private media',
  async () => {
    const file = fileURLToPath(new URL('./worker-acceptance.mjs', import.meta.url))
    const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 200_000 })
    expect(stdout).toContain('PASS unload closed admission')
  },
  210_000,
)
