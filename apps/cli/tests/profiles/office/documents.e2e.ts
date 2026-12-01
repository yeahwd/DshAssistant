/** Native authoring templates preserve source files and produce independently inspected objects. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect, it } from 'vitest'

const repository = fileURLToPath(new URL('../../../../..', import.meta.url))
const fixtures = join(repository, 'apps/web/tests/fixtures/office/quarterly')
const python = process.env.DSH_OFFICE_PYTHON

it.skipIf(!python)('creates editable Chinese documents and rejects overwriting each source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-documents-'))
  try {
    for (const format of ['docx', 'xlsx', 'pptx']) {
      const script = join(repository, `packages/skill/skill-office/assets/office-${format}/references/quarterly_report.py`)
      const args = [script, join(fixtures, 'data.json'), join(root, `report.${format}`)]
      await execa(python!, args)
      const before = await readFile(join(root, `report.${format}`))
      const retry = await execa(python!, args, { reject: false })
      expect(retry.exitCode).not.toBe(0)
      expect(retry.stderr).toContain('FileExistsError')
      expect(await readFile(join(root, `report.${format}`))).toEqual(before)
    }
    const result = await execa(python!, [join(fixtures, 'verify.py'), root, 'original'])
    expect(JSON.parse(result.stdout)).toMatchObject({ nativeObjects: true, preservedContent: true })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
