/** Lossless UTF-8 Markdown selection mapping. */
import type { DocumentEditProvider, TextChange } from './types.ts'

function display(raw: string): string { return raw.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n') }

function boundary(text: string, offset: number): boolean {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length
    && !(offset > 0 && /[\uD800-\uDBFF]/u.test(text.charAt(offset - 1)) && /[\uDC00-\uDFFF]/u.test(text.charAt(offset)))
}

function rawOffset(raw: string, n: number): number {
  let i = raw.startsWith('\uFEFF') ? 1 : 0
  for (let unit = 0; unit < n; unit++) i += raw.startsWith('\r\n', i) ? 2 : 1
  return i
}

/** Markdown preserves its BOM and all bytes outside the changed selection. */
export const markdown: DocumentEditProvider = {
  extensions: ['md', 'markdown'],
  display,
  replace(raw, start, end, replacement) {
    const text = display(raw)
    if (end < start || !boundary(text, start) || !boundary(text, end)) throw new RangeError('Invalid selection')
    if (!replacement.isWellFormed() || replacement.includes('\0')) throw new RangeError('Invalid replacement')
    const offset = rawOffset(raw, start)
    const before = raw.slice(offset, rawOffset(raw, end))
    const separator = (before.match(/\r\n|[\r\n]/u) ?? raw.match(/\r\n|[\r\n]/u))?.[0] ?? '\n'
    return { offset, before, after: replacement.replace(/\r\n?|\n/gu, separator) }
  },
}

/**
 * Find the smallest common-prefix/suffix edit, preserving untouched line endings.
 * @param provider Active file format.
 * @param raw Current source.
 * @param draft Editor contents.
 * @returns File splice.
 */
export function manualChange(provider: DocumentEditProvider, raw: string, draft: string): TextChange {
  const original = provider.display(raw)
  let start = 0
  while (start < original.length && start < draft.length && original[start] === draft[start]) start++
  if (!boundary(original, start) || !boundary(draft, start)) start--
  let suffix = 0
  const remaining = Math.min(original.length, draft.length) - start
  while (suffix < remaining && original.at(-1 - suffix) === draft.at(-1 - suffix)) suffix++
  if (!boundary(original, original.length - suffix) || !boundary(draft, draft.length - suffix)) suffix--
  return provider.replace(raw, start, original.length - suffix, draft.slice(start, draft.length - suffix))
}

/**
 * Apply a verified splice to the original text.
 * @param raw Current source.
 * @param change Version-checked splice.
 * @returns Reconstructed complete file.
 */
export function applyChange(raw: string, change: TextChange): string {
  if (raw.slice(change.offset, change.offset + change.before.length) !== change.before) throw new Error('Source selection changed')
  return raw.slice(0, change.offset) + change.after + raw.slice(change.offset + change.before.length)
}
