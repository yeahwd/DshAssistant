/** Local, category-selective Desktop data copies. A transfer never writes into a live profile. */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

/** File groups available in the native Office data menu. */
export type OfficeDataCategory = 'sessions' | 'workspace' | 'settings'

interface Entry {
  path: string
  sha256: string | null
}

const settings = ['desktop/locale-cache', 'desktop/settings.json', 'desktop/window.json', 'keybindings.json']

async function checksum(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    if (!(await file.stat()).isFile()) throw new Error('Expected a regular file')
    const hash = createHash('sha256')
    const stream: AsyncIterable<Buffer> = file.createReadStream({ autoClose: false })
    for await (const block of stream) hash.update(block)
    return hash.digest('hex')
  } finally { await file.close() }
}

async function optionalStat(path: string) {
  try { return await lstat(path) }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

async function inventory(root: string, category: OfficeDataCategory): Promise<Entry[]> {
  const entries: Entry[] = []
  const visit = async (name: string): Promise<void> => {
    const path = join(root, name)
    const stat = await lstat(path)
    if (stat.isFile()) entries.push({ path: name, sha256: await checksum(path) })
    else if (stat.isDirectory()) {
      entries.push({ path: name, sha256: null })
      for (const child of (await readdir(path)).sort()) await visit(name + '/' + child)
    } else throw new Error('Linked and special files cannot be transferred')
  }
  if (category === 'settings') {
    for (const name of settings) {
      const path = join(root, name)
      const parent = dirname(path)
      if ((await optionalStat(parent))?.isSymbolicLink()) throw new Error('Linked settings directory')
      const stat = await optionalStat(path)
      if (stat) {
        if (!stat.isFile()) throw new Error('Expected a settings file')
        await visit(name)
      }
    }
  } else {
    for (const name of (await readdir(root)).sort()) await visit(name)
  }
  return entries
}

/**
 * Export a checked directory archive, or restore its files into a fresh child of the selected destination.
 * @param operation - Export reads a stopped or quiescent source. Import checks the recorded digest of every selected file.
 * @param category - Selected group. Settings include only the shell preferences, locale and keybindings.
 * @param source - Source directory for export, or the completed archive directory for import.
 * @param destination - Existing parent outside the source tree; each operation gets a unique directory.
 * @returns Directory containing the completed archive or restored files.
 */
export async function transferOfficeData(operation: 'export' | 'import', category: OfficeDataCategory,
  source: string, destination: string): Promise<string> {
  const sourceRoot = await realpath(source)
  const parent = await realpath(destination)
  const fromSource = relative(sourceRoot, parent)
  if (!isAbsolute(fromSource) && fromSource !== '..' && !fromSource.startsWith('..' + sep)) {
    throw new Error('Select a destination outside the source directory')
  }
  const importing = operation === 'import'
  const input = importing ? join(sourceRoot, 'files') : sourceRoot
  if (!(await lstat(input)).isDirectory()) throw new Error('Expected an archive directory')
  const entries = await inventory(input, category)
  if (importing && category === 'settings') {
    const all = await inventory(input, 'workspace')
    if (all.some(entry => entry.path !== 'desktop' && !settings.includes(entry.path))) throw new Error('Unexpected settings file')
  }
  const manifest = { format: 'dsh-office-transfer-v1', category, entries }
  if (importing) {
    const path = join(sourceRoot, 'manifest.json')
    if (!(await lstat(path)).isFile()) throw new Error('Expected an archive manifest')
    const saved: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (JSON.stringify(saved) !== JSON.stringify(manifest)) throw new Error('Archive verification failed')
  }
  const slot = await mkdtemp(join(parent, 'DSH-Office-'))
  try {
    const stage = join(slot, '.partial')
    const files = importing ? stage : join(stage, 'files')
    await mkdir(files, { recursive: true, mode: 0o700 })
    for (const entry of entries) {
      const target = join(files, entry.path)
      if (entry.sha256 === null) await mkdir(target, { recursive: true, mode: 0o700 })
      else {
        await mkdir(dirname(target), { recursive: true, mode: 0o700 })
        await copyFile(join(input, entry.path), target, constants.COPYFILE_EXCL)
      }
    }
    for (const root of [files, input]) {
      if (JSON.stringify(await inventory(root, category)) !== JSON.stringify(entries)) throw new Error('Files changed during transfer')
    }
    if (!importing) await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
    const completed = join(slot, importing ? category : 'archive')
    await rename(stage, completed)
    return completed
  } catch (error) {
    await rm(slot, { recursive: true, force: true })
    throw error
  }
}
