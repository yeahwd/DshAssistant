/** Run two workplace members and their Agents against real private object storage. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it.skipIf(!process.env.DSH_TEST_RCLONE).each(['md', 'txt'])('merges .%s documents and enforces live review permissions across clients', async (extension) => {
  const script = fileURLToPath(new URL('../../../../web/tests/workplace/collaboration-acceptance.mjs', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [script], {
    timeout: 150000,
    env: { ...process.env, DSH_TEST_COLLAB_TEXT: extension },
  })
  expect(stdout).toContain('source deletion and listener unload closed access')
}, 160000)
