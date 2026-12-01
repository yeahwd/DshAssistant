/** Isolated Automation API command. The connector serializes the complete function into the workbook. */
import type { WorkbookCell, WorkbookSelection, WorkbookValue } from '@deepseek-ai/dsh-document-edit/types'

interface NamedRange { GetRefersTo(): string; GetRefersToRange(): Range | null; Delete(): boolean }
interface Sheet {
  GetDefName(name: string): NamedRange | null
  GetSelection(): Range
  GetName(): string
  GetAllCharts(): { GetName(): string; Select(): void }[]
}
interface Range {
  GetAreas(): { GetCount(): number }
  MergeArea: Range | null
  GetRowsCount(): number
  GetColumnsCount(): number
  GetCellsCount(): number
  GetCells(row: number, col: number): Range
  GetWorksheet(): Sheet
  GetAddress(row: boolean, column: boolean, style: string, external: boolean): string
  GetValue(): string | number | boolean
  GetFormula(): string
  GetNumberFormat(): string | null
  SetValue(value: (string | boolean | number)[][]): boolean
}
declare const Api: {
  GetActiveSheet(): Sheet
  AddDefName(name: string, ref: string, hidden: boolean): boolean
  GetDefName(name: string): NamedRange | null
  Calculate?: () => boolean
}
/** Inputs carried through the editor SDK's per-command scope. */
export type WorkbookAction =
  | { action: 'capture'; name: string; maxCells: number }
  | { action: 'release'; name: string }
  | { action: 'write'; name: string; expected: WorkbookSelection; values: WorkbookValue[][]; maxCells: number }
  | { action: 'charts' }
  | { action: 'select-chart'; sheet: string; chart: string }
declare const Asc: { scope: WorkbookAction }

/** Outcome returned by the engine after one command. */
export type WorkbookOutcome = { kind: 'selection'; selection: WorkbookSelection } | { kind: 'charts'; sheet: string; names: string[] }
  | { kind: 'done' | 'conflict' | 'unsupported' | 'uncertain' }

/**
 * Read and update the same named range even after a sheet rename or caret move.
 * @returns Observed values after recalculation, or an explicit refusal.
 */
export function workbookCommand(): WorkbookOutcome {
  const request = Asc.scope
  const sheet = Api.GetActiveSheet()
  if (request.action === 'charts') return { kind: 'charts', sheet: sheet.GetName(), names: sheet.GetAllCharts().map(chart => chart.GetName()) }
  if (request.action === 'select-chart') {
    const charts = sheet.GetAllCharts().filter(chart => chart.GetName() === request.chart)
    if (sheet.GetName() !== request.sheet || charts.length !== 1 || !charts[0]) return { kind: 'conflict' }
    charts[0].Select()
    return { kind: 'done' }
  }
  const named = request.action === 'capture' ? sheet.GetDefName(request.name) : Api.GetDefName(request.name)
  if (request.action === 'release') {
    named?.Delete()
    return { kind: 'done' }
  }
  const target = request.action === 'capture' ? sheet.GetSelection() : named?.GetRefersTo() && !named.GetRefersTo().includes('#REF!') ? named.GetRefersToRange() : null
  if (!target) return { kind: 'conflict' }
  if (!Api.Calculate || target.GetAreas().GetCount() !== 1) return { kind: 'unsupported' }
  const rows = target.GetRowsCount(), cols = target.GetColumnsCount()
  const address = target.GetAddress(true, true, 'xlA1', false)
  if (!/^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/.test(address) || rows < 1 || cols < 1 ||
    rows * cols > request.maxCells || target.GetCellsCount() !== rows * cols) return { kind: 'unsupported' }
  function read(range: Range): WorkbookSelection | null {
    const cells: WorkbookCell[][] = []
    for (let r = 1; r <= rows; r++) {
      const line: WorkbookCell[] = []
      for (let c = 1; c <= cols; c++) {
        const cell = range.GetCells(r, c), value = cell.GetValue(), raw = cell.GetFormula(), format = cell.GetNumberFormat()
        if (cell.MergeArea?.GetCellsCount() !== 1 || format === null || (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean')) return null
        const formula = typeof raw === 'string' && raw.startsWith('=') ? raw : null
        // An ambiguous literal cannot safely pass through SetValue during undo.
        if (typeof value === 'string' && /^[=+@-]/.test(value) && (!formula || formula === value)) return null
        line.push({ value, formula, format })
      }
      cells.push(line)
    }
    return { sheet: range.GetWorksheet().GetName(), address, cells }
  }
  const observed = read(target)
  if (!observed) return { kind: 'unsupported' }
  if (request.action === 'capture') {
    const ref = "'" + observed.sheet.replaceAll("'", "''") + "'!" + address
    if (named || !Api.AddDefName(request.name, ref, true)) return { kind: 'unsupported' }
    return { kind: 'selection', selection: observed }
  }
  if (observed.address !== request.expected.address ||
    (observed.sheet !== request.expected.sheet && request.values.some(row => row.some(input => typeof input === 'object' && input.formula.includes('!')))) ||
    JSON.stringify(observed.cells) !== JSON.stringify(request.expected.cells) || request.values.length !== rows ||
    request.values.some(line => line.length !== cols)) return { kind: 'conflict' }
  const values = request.values.map(line => line.map(cell => typeof cell === 'object' ? cell.formula : cell))
  if (!target.SetValue(values) || !Api.Calculate()) return { kind: 'uncertain' }
  const after = read(target)
  if (!after) return { kind: 'uncertain' }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const cell = after.cells[r]?.[c], expected = request.values[r]?.[c]
    if (!cell || cell.format !== observed.cells[r]?.[c]?.format ||
      (typeof expected === 'object' ? cell.formula !== expected.formula : cell.value !== expected || cell.formula !== null)) return { kind: 'uncertain' }
  }
  return { kind: 'selection', selection: after }
}
