/** Install synthetic, already-issued grants for the bundled OAuth adapter on the first fixture boot. */
import { readFile, writeFile } from 'node:fs/promises'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
export const inject = ['credentials']
export async function apply(ctx, { input, marker }) {
  let first = true
  try {
    await readFile(marker)
    first = false
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  for (const row of JSON.parse(await readFile(input, 'utf8'))) {
    if (!first && !row.replace) continue
    await ctx.credentials.modifyRecord(credentialKey('connector-oauth', row.id), async () => ({
      kind: 'grant',
      payload: row.grant,
    }))
  }
  if (first) await writeFile(marker, 'seeded', { flag: 'wx', mode: 0o600 })
}
