/** Selected cells keep their scalar types, formula syntax and bounded dimensions. */
import { expect, it } from 'vitest'
import { parseReplacement, parseSelection } from '../src/workbook.ts'

const cell = { value: 12, formula: '=B2*$B$4', format: '0.00' }
const range = { sheet: 'Budget', address: '$C$2', cells: [[cell]] }

it('admits current-sheet and explicitly qualified local references', () => {
  expect(parseSelection(JSON.stringify(range), 4)).toEqual(range)
  for (const value of [false, 0, 'text', { formula: "=ROUND(SUM('Q 1'!A1:B3)*$B$4,2)" }]) {
    expect(JSON.parse(parseReplacement(JSON.stringify([[value]]), range))).toEqual([[value]])
  }
})
it.each(['=[other.xlsx]Sheet1!A1', '=HYPERLINK(A1)', '=XFE1', '=1+', '=1 2', '=SUM(A2', '=SUM(A1,,A2)', '=A1&"x"'])('refuses unreviewable formula %s', (formula) => {
  expect(() => parseReplacement(JSON.stringify([[{ formula }]]), range)).toThrow()
})
it('refuses implicit formulas, resized proposals, shifted coordinates and oversized selections', () => {
  for (const rows of [[['=2']], [[2, 3]], [[]]]) expect(() => parseReplacement(JSON.stringify(rows), range)).toThrow()
  for (const address of ['$XFE$1', 'A1:C1', 'A1:A1:C4', 'A1048577']) expect(() => parseSelection(JSON.stringify({ ...range, address }), 1)).toThrow()
  expect(() => parseSelection(JSON.stringify({ ...range, address: 'B2:C2', cells: [[cell, cell]] }), 1)).toThrow()
})

it('normalizes a flat single-row reply and rejects ambiguous orientation for multiple rows', () => {
  const row = [5, { formula: '=B2*$B$4+2' }]
  expect(JSON.parse(parseReplacement(JSON.stringify(row), { ...range, cells: [[cell, cell]] }))).toEqual([row])
  expect(() => parseReplacement(JSON.stringify(row), { ...range, cells: [[cell], [cell]] })).toThrow()
  expect(() => parseReplacement(JSON.stringify([5, ['text']]), { ...range, cells: [[cell, cell]] })).toThrow()
})
