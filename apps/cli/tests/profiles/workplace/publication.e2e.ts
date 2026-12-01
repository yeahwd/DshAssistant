/** Exercise the installed publication manager, isolated visitor origin and independent S3 process. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE)(
  'serves the selected version, reverses and withdraws it across restarts',
  async () => {
    const script = fileURLToPath(new URL('../../../../web/tests/workplace/publication-acceptance.mjs', import.meta.url))
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 140000 })
    expect(stdout).toContain('PASS preview-only and unload')
  },
  150000,
)
