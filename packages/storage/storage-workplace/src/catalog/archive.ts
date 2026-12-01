/** Read the install manifest from the exact npm archive submitted for review. */
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import semver from 'semver'
import { Parser } from 'tar'
import { z } from 'zod'
import { ObjectError } from '../objects.ts'

/** Private operator limits and the organization allowed to publish in this namespace. */
export const catalogSettings = z
  .object({
    organization: z.string().min(1),
    scope: z
      .string()
      .regex(/^@[a-z0-9][a-z0-9-]*$/u)
      .refine(s => s !== '@deepseek-ai'),
    maxExpandedBytes: z.int().positive().max(134217728),
    maxFiles: z.int().positive(),
    maxVersions: z.int().positive(),
  })
  .strict()
const range = z
  .string()
  .min(1)
  .refine(v => semver.validRange(v) !== null)
const deps = z.record(z.string().regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u), range)
const patch = z.string().regex(/^(?:\.\/)?(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.ya?ml$/u)
/** Package fields consumed by compatibility checks and npm dependency resolution. */
export const catalogManifest = z.object({
  name: z
    .string()
    .max(214)
    .regex(/^@[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/u),
  version: z.string().refine(v => semver.valid(v) === v),
  engines: z.object({ dsh: range }).catchall(z.string()),
  dsh: z.object({ bundle: z.object({ patch }) }),
  dependencies: deps.optional(),
  optionalDependencies: deps.optional(),
  peerDependencies: deps.optional(),
  peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean() })).optional(),
  os: z.array(z.string()).optional(),
  cpu: z.array(z.string()).optional(),
  libc: z.array(z.string()).optional(),
})
const invalid = () => new ObjectError(422, 'invalid-bundle-archive')

/** Inspect bounded regular npm files without extracting or executing package content.
 * @param bytes Compressed bytes verified by the object store.
 * @param limits Namespace, maximum expanded bytes and file count.
 * @returns Install manifest and npm integrity over the original archive.
 */
export async function inspectArchive(
  bytes: Buffer,
  limits: z.infer<typeof catalogSettings>,
): Promise<{ manifest: z.infer<typeof catalogManifest>; integrity: string }> {
  try {
    const tar = await promisify(gunzip)(bytes, { maxOutputLength: limits.maxExpandedBytes })
    if (tar.toString('ascii', 257, 262) !== 'ustar') throw invalid()
    const files = new Set<string>(),
      parts: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      const parser = new Parser({
        strict: true,
        onReadEntry(entry) {
          if (
            entry.type !== 'File' ||
            !entry.path.startsWith('package/') ||
            entry.path.includes('\\') ||
            entry.path.split('/').some(s => ['', '.', '..', 'node_modules'].includes(s)) ||
            files.has(entry.path) ||
            files.size >= limits.maxFiles
          ) {
            reject(invalid())
            entry.resume()
            return
          }
          files.add(entry.path)
          if (entry.path === 'package/package.json') entry.on('data', (chunk: Buffer) => parts.push(chunk))
          entry.resume()
        },
      })
      parser.on('error', reject).on('end', resolve)
      parser.end(tar)
    })
    const source: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'))
    const manifest = catalogManifest.parse(source)
    if (
      !manifest.name.startsWith(limits.scope + '/') ||
      !files.has('package/' + manifest.dsh.bundle.patch.replace(/^\.\//u, ''))
    )
      throw invalid()
    return { manifest, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') }
  } catch (_error) {
    throw invalid()
  }
}
