/** Opt-in MiniMax governance check. The test profile receives only the selected managed credential. */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import YAML from 'js-yaml'
import { boot, keys, objectServer, prepare } from './profile-fixture.mjs'

const key = YAML.load(await readFile(process.env.DSH_TEST_MINIMAX_FILE, 'utf8')).refs?.MINIMAX_CN_API_KEY
assert.ok(typeof key === 'string' && key.length > 0, 'Selected MiniMax credential missing')
const root = await mkdtemp(join(tmpdir(), 'dsh-governance-model-'))
let app, store
try {
  await prepare(root)
  store = await objectServer(root)
  const overlay = JSON.parse(await readFile(join(root, 'observer.yml'), 'utf8')), result = join(root, 'model-result.json')
  overlay.unshift({ id: 'llm-pi-ai', config: { providers: { 'minimax-cn': { apiKeyEnv: 'MINIMAX_CN_API_KEY' } } } })
  overlay.push({ insert: [{ id: 'governance-model', required: true, name: new URL('./governance-model.mjs', import.meta.url).href,
    config: { result, memberKey: keys.sam, adminKey: keys.ada, challenge: 'S34' + randomBytes(5).toString('hex') } }] })
  await writeFile(join(root, 'observer.yml'), JSON.stringify(overlay))
  process.env.DSH_WORKPLACE_GOVERNANCE = '1'
  process.env.MINIMAX_CN_API_KEY = key
  try { app = await boot(root, store.endpoint) }
  catch { throw new Error('Model profile could not start') }
  let receipt
  for (let i = 0; i < 800; i++) {
    try { receipt = JSON.parse(await readFile(result, 'utf8')); break }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    await delay(100)
  }
  console.log(JSON.stringify(receipt ?? { error: 'profile-timed-out' }))
  assert.ok(receipt?.before?.policy && receipt?.after?.policy && receipt?.allowed?.matched, 'Real model acceptance incomplete')
} finally {
  delete process.env.MINIMAX_CN_API_KEY
  try { await app?.close() } finally { try { await store?.close() } finally { await rm(root, { recursive: true, force: true }) } }
}
