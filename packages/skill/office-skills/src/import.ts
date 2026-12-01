/** Bounded local instruction bundle copying and existing filesystem-provider validation. */
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FileSystemSkillProvider } from '@deepseek-ai/dsh-skill-filesystem'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { requirementsSchema } from './spec.ts'
import type { OfficeSkillVersion } from './types.ts'

/** Deployment bounds applied to the complete imported directory. */
export interface ImportLimits {
  /** Maximum combined number of files and directories in one import. */
  maxFiles: number
  /** Maximum total file bytes in one import. */
  maxBytes: number
  /** Maximum UTF-8 bytes in the root SKILL.md file. */
  maxInstructionBytes: number
}

/** Copy a bundle without executing scripts or changing the source.
 * @param ctx Host plugin context used by the standard skill parser.
 * @param source Absolute directory or SKILL.md path.
 * @param root Private managed library directory.
 * @param limits Validated deployment limits.
 * @param version Monotonic installed version.
 * @returns A validated, unpublished version; the caller owns its directory until metadata commits.
 */
export async function importSkill(
  ctx: Context, source: string, root: string, limits: ImportLimits, version: number,
): Promise<OfficeSkillVersion> {
  if (!isAbsolute(source)) throw invalid('absolute-path')
  const sourceInfo = await lstat(source)
  if (sourceInfo.isSymbolicLink()) throw invalid('symbolic-link')
  if (!sourceInfo.isDirectory() && (!sourceInfo.isFile() || basename(source) !== 'SKILL.md')) throw invalid('skill-directory')
  const directory = await realpath(sourceInfo.isDirectory() ? source : dirname(source))
  const library = await realpath(root)
  if (!relative(directory, library).startsWith('..')) throw invalid('library-inside-source')
  const id = randomUUID()
  const destination = join(library, id)
  await mkdir(destination)
  let count = 0
  let bytes = 0
  const copy = async (from: string, to: string): Promise<void> => {
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const path = join(from, entry.name)
      const target = join(to, entry.name)
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) throw invalid('unsupported-file')
      count += 1
      if (count > limits.maxFiles) throw invalid('file-limit')
      if (entry.isDirectory()) { await mkdir(target); await copy(path, target); continue }
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const info = await file.stat()
        if (!info.isFile() || bytes + info.size > limits.maxBytes) throw invalid('byte-limit')
        const data = Buffer.alloc(Math.min(limits.maxBytes - bytes, info.size) + 1)
        let read = 0
        while (read < data.length) {
          const part = await file.read(data, read, data.length - read)
          if (part.bytesRead === 0) break
          read += part.bytesRead
        }
        bytes += read
        if (read > info.size || bytes > limits.maxBytes) throw invalid('file-changed-or-byte-limit')
        if (entry.name === 'SKILL.md' && from === directory && read > limits.maxInstructionBytes) throw invalid('instruction-limit')
        const output = await open(target, 'wx', info.mode & 0o777)
        try { await output.writeFile(data.subarray(0, read)) } finally { await output.close() }
      } finally { await file.close() }
    }
  }
  try {
    await copy(directory, destination)
    const controller = new AbortController()
    const provider = new FileSystemSkillProvider(ctx, { signal: controller.signal, invalidate: () => {} }, {
      includeDefaultRoots: false, customSkillDirs: [root], watch: false, providerName: 'office-library-parser',
    })
    try {
      const observation = await provider.list({})
      const candidates = Array.isArray(observation) ? observation : observation.candidates
      const candidate = candidates.find(item => item.path === join(destination, 'SKILL.md'))
      if (candidate === undefined) throw invalid('frontmatter')
      const definition = await provider.get(candidate, {})
      if (definition === undefined || definition.content.trim() === '') throw invalid('instructions')
      const metadata = z.object({ dsh: z.object({ requires: requirementsSchema.optional() }).strict().optional() })
        .loose().safeParse(definition.metadata ?? {})
      if (!metadata.success) throw invalid('dependencies')
      return { version, directory: id, definition: { ...definition, provider: 'office-library', source: 'office-library' }, requirements: metadata.data.dsh?.requires ?? { commands: [], bundles: [] } }
    } finally { await provider.dispose(); controller.abort() }
  } catch (error) {
    await rm(destination, { recursive: true, force: true })
    throw error
  }
}

/** Classify invalid imports without disclosing filesystem diagnostics to the UI.
 * @param reason Stable validation reason.
 * @returns Typed import rejection.
 */
export function invalid(reason: string): RemoteError<'office-skills/invalid'> { return new RemoteError('office-skills/invalid', 'Choose a valid local instruction bundle and retry', { reason }) }
