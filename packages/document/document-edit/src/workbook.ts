/** Validate bounded rectangular selections and typed replacement matrices at the model and wire interfaces. */
import { z } from 'zod'

const scalar = z.union([z.string(), z.number(), z.boolean()])
const observed = z.object({ value: scalar, formula: z.string().nullable(), format: z.string() }).strict()
const range = z.object({ sheet: z.string().min(1).max(31), address: z.string(), cells: z.array(z.array(observed)) }).strict()
const replacement = z.union([scalar, z.object({ formula: z.string() }).strict()])
const matrix = z.array(z.array(replacement))
const reference = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/

/** A reviewed XLSX cell contains a scalar or an explicit formula. */
export type WorkbookValue = string | number | boolean | { formula: string }
/** Input, cached value and number format read from an engine cell. */
export interface WorkbookCell { value: string | number | boolean; formula: string | null; format: string }
/** Contiguous region displayed in the review. */
export interface WorkbookSelection { sheet: string; address: string; cells: WorkbookCell[][] }

function point(ref: string): [number, number] {
  const match = reference.exec(ref)
  if (!match) throw new Error('Invalid cell reference')
  const col = Array.from(match[1] ?? '').reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0)
  const row = Number(match[2])
  if (col > 16384 || row > 1048576) throw new Error('Reference outside the worksheet')
  return [row, col]
}

/**
 * Parse a wire selection and verify its grid against its A1 reference.
 * @param json Metadata and cells captured by the editor.
 * @param maxCells Maximum permitted cell count.
 * @returns Rectangular selection.
 */
export function parseSelection(json: string, maxCells: number): WorkbookSelection {
  const result = range.parse(JSON.parse(json))
  const refs = result.address.split(':')
  if (refs.length > 2 || !refs[0]) throw new Error('Expected one range')
  const [r1, c1] = point(refs[0])
  const [r2, c2] = point(refs[1] ?? refs[0])
  const height = r2 - r1 + 1, width = c2 - c1 + 1
  if (width < 1 || height < 1 || width * height > maxCells || result.cells.length !== height ||
    result.cells.some(row => row.length !== width)) throw new Error('Unexpected selection dimensions')
  return result
}

// Local A1 references, arithmetic, ranges, quoted sheet names and common calculation functions.
const formulaTokens = [
  /'(?:[^'\[\]|]|'')+'!|[a-z_][a-z_0-9.]*!/, /\$?[a-z]{1,3}\$?[1-9]\d*\b/,
  /(?:SUM|AVERAGE|MIN|MAX|COUNT|ROUND|IF|ABS)(?=\s*\()/, /(?:\d+(?:\.\d*)?|\.\d+)/, /<=|>=|<>|[()+*/,:^%=<>-]/,
].map(pattern => pattern.source).join('|')
function localFormula(value: string): boolean {
  if (!value.startsWith('=')) return false
  const expression = value.slice(1).trim(), tokens = new RegExp(formulaTokens, 'iy')
  const groups: boolean[] = []
  let pos = 0, operand = true, functionName = false, needsRef = false
  while (pos < expression.length) {
    tokens.lastIndex = pos
    if (/\s/.test(expression.charAt(pos))) { pos++; continue }
    const token = tokens.exec(expression)?.[0]
    if (!token) return false
    pos = tokens.lastIndex
    if (needsRef && !reference.test(token.toUpperCase())) return false
    if (functionName && token !== '(') return false
    if (token === '(' && operand) { groups.push(functionName); functionName = false; continue }
    if (token === ')' && !operand && groups.length) { groups.pop(); continue }
    if (token === ',' && !operand && groups.at(-1)) { operand = true; continue }
    if (operand && (token === '+' || token === '-')) continue
    if (!operand && token === '%') continue
    if (!operand && /^(?:[+*/^=<>-]|<=|>=|<>)$/.test(token)) { operand = true; continue }
    if (!operand && token === ':') { needsRef = true; operand = true; continue }
    if (!operand) return false
    if (token.endsWith('!')) { needsRef = true; continue }
    if (reference.test(token.toUpperCase())) { point(token.toUpperCase()); needsRef = false }
    else if (/^[A-Z]+$/i.test(token)) { functionName = true; continue }
    else if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) return false
    operand = false
  }
  return !operand && groups.length === 0
}

/**
 * Validate a complete model response before authorizing a single range write.
 * @param json Proposed matrix of scalar values and local formulas.
 * @param selection Original range.
 * @returns Canonical JSON retaining every cell type.
 */
export function parseReplacement(json: string, selection: WorkbookSelection): string {
  const proposed: unknown = JSON.parse(json)
  // A flat array identifies every column unambiguously only for a single selected row.
  const oneRow = selection.cells.length === 1 && Array.isArray(proposed) && proposed.every(cell => !Array.isArray(cell))
  const rows = matrix.parse(oneRow ? [proposed] : proposed)
  if (rows.length !== selection.cells.length || rows.some((row, i) => row.length !== selection.cells[i]?.length)) throw new Error('Changed range size')
  for (const row of rows) for (const value of row) {
    if (typeof value === 'object' ? !localFormula(value.formula) : typeof value === 'string' && /^[=+@-]/.test(value)) {
      throw new Error('Use an explicit local formula or a literal cell value')
    }
  }
  return JSON.stringify(rows)
}
