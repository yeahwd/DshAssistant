/** Run the organization identity and recovery flow against independent public Web profiles. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it('isolates organization resources and preserves revocation through recovery', async () => {
  const script = fileURLToPath(new URL('./workplace/acceptance.mjs', import.meta.url))
  const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 180_000 })
  expect(stdout).toContain('plugin unload and local backup restoration')
}, 190_000)
