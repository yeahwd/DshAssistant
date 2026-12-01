/** Sign the finalized private delivery index after checking every listed package digest. */
import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
const [index, keyFile] = process.argv.slice(2)
if (!index || !keyFile) throw new Error('Usage: node sign-workplace-catalog.mjs /path/index.json /path/private-key.pem')
const bytes = await readFile(index)
const entries = JSON.parse(bytes.toString('utf8')),
  ids = new Set(),
  versions = new Set()
if (!Array.isArray(entries)) throw new Error('Expected an array of desktop packages')
for (const row of entries) {
  if (
    !row ||
    typeof row !== 'object' ||
    !['id', 'version', 'file'].every(
      field => typeof row[field] === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/u.test(row[field]),
    ) ||
    !/^(darwin-(arm64|x64)|win32-(arm64|x64)|linux-(arm64|x64|loong64))$/u.test(row.platform) ||
    versions.has(row.platform + '/' + row.version) ||
    ids.has(row.id)
  )
    throw new Error('Invalid package entry')
  versions.add(row.platform + '/' + row.version)
  ids.add(row.id)
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(join(dirname(index), row.file))) digest.update(bytes)
  if (digest.digest('hex') !== row.sha256) throw new Error('Package digest mismatch: ' + row.id)
}
const key = createPrivateKey(await readFile(keyFile))
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 publisher key')
const signature = sign(null, bytes, key),
  temporary = join(dirname(index), randomUUID() + '.sig')
await writeFile(temporary, signature, { flag: 'wx', mode: 0o600 })
try {
  await rename(temporary, join(dirname(index), 'index.sig'))
} catch (error) {
  await unlink(temporary)
  throw error
}
