/** Bounded ZIP inspection without extraction or execution. */
import { Unzip, UnzipInflate } from 'fflate'
import { z } from 'zod'
import { AccessError } from './access.ts'
import { resourceFinding, type ResourceContent } from './resource-state.ts'

/** Stable failures presented by the resource editor. */
export class ResourceError extends AccessError {
  constructor(readonly reason: string, status: 400 | 403 | 409 | 503 = 400) { super(status) }
}
/** Inspect resource instructions and supporting files for review indicators.
 * @param files Validated text files.
 * @returns Findings with exact file and line references.
 */
export function inspectResource(files: ResourceContent['files']): z.infer<typeof resourceFinding>[] {
  const findings: z.infer<typeof resourceFinding>[] = []
  for (const file of files) {
    if (/\.(?:sh|py|js|mjs|ts|ps1|exe|dll|so|wasm)$/iu.test(file.path)) findings.push({ path: file.path, line: 1, kind: 'executable' })
    const patterns = [['network', /https?:\/\//u], ['secret', /(?:api[_-]?key|password|secret)\s*[:=]\s*\S+/iu], ['instruction', /ignore.{0,20}instructions|bypass.{0,20}permission|忽略.{0,12}指令|绕过.{0,12}权限/iu]] as const
    file.text.split('\n').forEach((line, i) => { for (const [kind, pattern] of patterns) if (pattern.test(line)) findings.push({ path: file.path, line: i + 1, kind }) })
  }
  return findings
}
/** Read a bounded instruction archive and its manifest without writing supplied paths.
 * @param encoded Base64 ZIP payload.
 * @param kind Required package family.
 * @param maxBytes Compressed and expanded byte limit from deployment configuration.
 * @returns Parsed package identity, instructions and supporting text files.
 */
export function readResourcePackage(encoded: string, kind: string, maxBytes: number): Pick<ResourceContent, 'files' | 'packageName' | 'packageVersion' | 'instructions'> {
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) throw new ResourceError('invalid-package')
  const bytes = Buffer.from(encoded, 'base64'), files: ResourceContent['files'] = [], names = new Set<string>()
  if (!bytes.length || bytes.length > maxBytes) throw new ResourceError('package-limit')
  let expanded = 0, count = 0
  try {
    const archive = new Unzip((entry) => {
      if (++count > 500) throw new ResourceError('package-limit')
      const path = entry.name
      if (!path || path.startsWith('/') || path.includes('\\') || /[\x00-\x1f:]/u.test(path) || path.split('/').some(p => p === '.' || p === '..') || names.has(path) || path.length > 512) throw new ResourceError('invalid-package-path')
      names.add(path)
      const chunks: Uint8Array[] = []
      entry.ondata = (error, chunk, final) => {
        if (error) throw error
        expanded += chunk.length
        if (expanded > maxBytes) throw new ResourceError('package-limit')
        chunks.push(chunk)
        if (final && !path.endsWith('/')) {
          const content = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
          if (content.includes('\0')) throw new ResourceError('unsupported-package-file')
          files.push({ path, text: content })
        }
      }
      entry.start()
    })
    archive.register(UnzipInflate)
    for (let offset = 0; offset < bytes.length; offset += 1024) {
      archive.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length)
    }
  } catch (error) { if (error instanceof ResourceError) throw error; throw new ResourceError('invalid-package') }
  const skill = files.find(f => f.path === 'SKILL.md'), manifest = files.find(f => f.path === 'plugin.json')
  if (kind === 'skills') {
    if (!skill) throw new ResourceError('missing-skill')
    const name = /^name:\s*["']?([a-z0-9][a-z0-9-]*)["']?\s*$/mu.exec(skill.text)?.[1]
    if (!name || !skill.text.startsWith('---\n')) throw new ResourceError('missing-skill')
    return { files, packageName: name, packageVersion: '', instructions: skill.text }
  }
  if (!manifest) throw new ResourceError('missing-manifest')
  let input: unknown
  try { input = JSON.parse(manifest.text) } catch (_error) { throw new ResourceError('missing-manifest') }
  const result = z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,119}$/u), version: z.string().min(1).max(80) }).safeParse(input)
  if (!result.success) throw new ResourceError('missing-manifest')
  return { files, packageName: result.data.name, packageVersion: result.data.version, instructions: files.find(f => f.path === 'README.md')?.text ?? '' }
}
