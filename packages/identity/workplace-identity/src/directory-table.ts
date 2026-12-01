/** Semantic member table with selectable rows and independently visible columns. */
import { escape as e } from './page.ts'

/** Render a directory table without changing the authorized row set.
 * @param columns Localized column keys, labels and optional header controls.
 * @param rows Escaped cell markup, beginning with the member selection checkbox; absent cells render empty.
 * @param selectAll Accessible label for selecting the current page.
 * @param empty Message for an empty filtered result.
 * @returns Table with the same columns in populated and empty states.
 */
export function directoryTable(
  columns: { key: string; label: string; header?: string }[],
  rows: string[][],
  selectAll: string,
  empty: string,
): string {
  return '<div class="tablewrap directory-table"><table><thead><tr><th scope="col"><input type="checkbox" data-select-all aria-label="' + e(selectAll) + '"></th>' +
    columns.map(column => '<th scope="col" data-column="' + column.key + '" data-label="' + e(column.label) + '"' + (column.key === 'role' ? ' hidden' : '') + '>' + (column.header ?? e(column.label)) + '</th>').join('') +
    '</tr></thead><tbody>' + (rows.length ? rows.map(cells => '<tr data-member><td>' + (cells[0] ?? '') + '</td>' + columns.map((column, i) => '<td data-column="' + column.key + '"' + (column.key === 'role' ? ' hidden' : '') + '>' + (cells[i + 1] ?? '') + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + String(columns.length + 1) + '" class="directory-empty">' + e(empty) + '</td></tr>') + '</tbody></table></div>'
}
