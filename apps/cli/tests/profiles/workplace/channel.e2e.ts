/** Exercise the assembled worker and Feishu callback protocol on isolated loopback services. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE || !process.env.DSH_TEST_WORKER_SOCKET || !process.env.DSH_TEST_WORKER_IMAGE)(
  'binds one private chat, deduplicates deliveries and returns actual Docker results to the original message',
  async () => {
    const file = fileURLToPath(new URL('../../../../web/tests/workplace/channel-acceptance.mjs', import.meta.url))
    const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 150000 })
    expect(stdout).toContain('PASS restart and unload')
  },
  160000,
)
