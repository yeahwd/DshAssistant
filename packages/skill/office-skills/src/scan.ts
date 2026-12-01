/** Static review indicators; these findings neither execute code nor grant permission. */
import { readFile, readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { SkillFinding } from './types.ts'

/** Inspect the already bounded, copied import without executing its resources.
 * @param directory Validated private import directory.
 * @returns Concrete static findings; an empty result is not a safety certification.
 */
export async function scanSkill(directory: string): Promise<SkillFinding[]> {
  const findings: SkillFinding[] = []
  const patterns: readonly [SkillFinding['kind'], RegExp][] = [
    ['policy', /ignore (?:all |previous |prior |the )*(?:instructions|rules)|bypass (?:approval|permissions)|忽略.{0,12}(?:指令|规则)|绕过.{0,12}(?:审批|权限)/iu],
    ['secrets', /(?:api[_ -]?key|password|credential|secret|token|凭据|密钥|密码)/iu],
    ['network', /https?:\/\/[^\s)]+/iu],
    ['destructive', /\brm\s+-[a-z]*r|\bRemove-Item\b|\bformat\s+[a-z]:|删除.{0,8}(?:文件|目录)/iu],
  ]
  const inspect = (path: string, content: string): (void) => {
    for (const [kind, pattern] of patterns) {
      const match = pattern.exec(content)
      if (match !== null) findings.push({ kind, path, line: content.slice(0, match.index).split('\n').length })
    }
  }
  inspect('SKILL.md', await readFile(join(directory, 'SKILL.md'), 'utf8'))
  const walk = async (path: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name
      if (entry.isDirectory()) { await walk(join(path, entry.name), name + '/'); continue }
      if (name === 'SKILL.md') continue
      const extension = extname(name).toLowerCase()
      if (['.js', '.mjs', '.cjs', '.ts', '.py', '.sh', '.bash', '.ps1', '.bat', '.cmd', '.exe', '.dll', '.so', '.dylib', '.wasm'].includes(extension)) findings.push({ kind: 'executable', path: name, line: 1 })
      if (['.md', '.txt', '.js', '.mjs', '.cjs', '.ts', '.py', '.sh', '.bash', '.ps1', '.bat', '.cmd'].includes(extension)) inspect(name, await readFile(join(path, entry.name), 'utf8'))
    }
  }
  await walk(directory, '')
  return findings
}
