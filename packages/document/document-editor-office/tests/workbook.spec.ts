/** Admission must preserve ordinary charted sheets and refuse unsupported content before editing. */
import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { inspectWorkbook } from '../src/workbook.ts'

const original = readFileSync(new URL('../../../../scripts/fixtures/office-edit/budget.xlsx', import.meta.url))
const max = 1048576
it('recognizes two worksheets and an attached chart in a real XLSX package', () => {
  expect(inspectWorkbook(original, max)).toEqual({ sheets: 2, charts: 1 })
  expect(() => inspectWorkbook(original, 64)).toThrow()
})
it.each([
  ['xl/vbaProject.bin', '', 'macro'], ['xl/externalLinks/externalLink1.xml', '', '<externalLink/>'],
  ['xl/worksheets/sheet1.xml', '<sheetData>', '<unknownWidget/><sheetData>'],
  ['xl/worksheets/sheet1.xml', '<sheetData>', '<extLst/><sheetData>'],
  ['xl/worksheets/sheet1.xml', 'B2*$B$4', '[Book1.xlsx]S1!A1'],
  ['xl/worksheets/sheet1.xml', 'B2*$B$4', 'WEBSERVICE(&quot;test&quot;)'],
  ['xl/_rels/workbook.xml.rels', 'Target=', 'TargetMode="External" Target='],
  ['xl/worksheets/_rels/sheet1.xml.rels', 'drawing1.xml', 'missing.xml'],
  ['[Content_Types].xml', 'spreadsheetml.sheet.main+xml', 'ms-excel.sheet.macroEnabled.main+xml'],
])('refuses unsupported or unresolved contents in %s', (path, token, insertion) => {
  const parts = unzipSync(original)
  const content = parts[path] ? strFromU8(parts[path]) : ''
  if (token) expect(content).toContain(token)
  parts[path] = strToU8(content.replace(token, insertion))
  expect(() => inspectWorkbook(zipSync(parts), max)).toThrow()
})
