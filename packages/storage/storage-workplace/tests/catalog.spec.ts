import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { c } from 'tar'
import { expect, it, onTestFinished } from 'vitest'
import { inspectArchive, catalogSettings } from '../src/catalog/archive.ts'

const limits = { organization: 'north', scope: '@workplace', maxFiles: 10, maxExpandedBytes: 65536, maxVersions: 4 }
const manifest = {
  name: '@workplace/example',
  version: '1.0.0',
  engines: { dsh: '>=0.1' },
  dsh: { bundle: { patch: './cordis.patch.yml' } },
  dependencies: { '@workplace/common': '1.0.0' },
  peerDependencies: { 'sample-peer': '^1.0.0' },
  peerDependenciesMeta: { 'sample-peer': { optional: true } },
}
async function pack(metadata: object) {
  const root = await mkdtemp(join(tmpdir(), 'catalog-archive-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'package'))
  await writeFile(join(root, 'package/package.json'), JSON.stringify(metadata))
  await writeFile(join(root, 'package/cordis.patch.yml'), '[]\n')
  const file = join(root, 'result.tgz')
  await c({ cwd: root, file, gzip: true }, ['package/package.json', 'package/cordis.patch.yml'])
  return readFile(file)
}
it('reads dependency, compatibility and integrity facts from the submitted bytes', async () => {
  const bytes = await pack(manifest)
  expect(await inspectArchive(bytes, limits)).toEqual({
    manifest,
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
  })
})
it.each([
  { ...manifest, name: '@another/example' },
  { ...manifest, version: 'next' },
  { ...manifest, engines: { dsh: 'later' } },
  { ...manifest, dependencies: { sample: 'file:../sample' } },
  { ...manifest, dsh: { bundle: { patch: './absent.yml' } } },
])('refuses manifests outside the namespace, dependency or bundle constraints %#', async (input) => {
  await expect(inspectArchive(await pack(input), limits)).rejects.toMatchObject({ status: 422 })
})
it('enforces expanded size and file count and refuses malformed compressed bytes', async () => {
  const bytes = await pack(manifest)
  await expect(inspectArchive(bytes, { ...limits, maxExpandedBytes: 64 })).rejects.toMatchObject({ status: 422 })
  await expect(inspectArchive(bytes, { ...limits, maxFiles: 1 })).rejects.toMatchObject({ status: 422 })
  await expect(inspectArchive(Buffer.from('sample'), limits)).rejects.toMatchObject({ status: 422 })
  expect(catalogSettings.safeParse({ ...limits, scope: '@deepseek-ai' }).success).toBe(false)
})
