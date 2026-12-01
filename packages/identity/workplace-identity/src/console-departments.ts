/** Server-rendered nested list of company departments with native disclosure controls. */
import type { DepartmentIndex } from './departments.ts'
import { escape as e } from './page.ts'

/** Render a department selector with aggregated roster counts.
 * @param tree Current company's ordered department index.
 * @param assignments Visible members' current departments.
 * @param choose Build the authenticated navigation form for a department.
 * @param expand Localized accessible label for a branch disclosure.
 * @returns Nested list items, initially expanded.
 */
export function departmentTreeItems(
  tree: DepartmentIndex,
  assignments: Iterable<string>,
  choose: (id: string, name: string, count: number) => string,
  expand: string,
): string {
  const counts = new Map<string, number>()
  for (const id of assignments) counts.set(id, (counts.get(id) ?? 0) + 1)
  const rows = [...tree.byId.values()]
  for (const row of rows.toReversed()) {
    if (row.parentId) counts.set(row.parentId, (counts.get(row.parentId) ?? 0) + (counts.get(row.id) ?? 0))
  }
  const html: string[] = []
  let open = 0
  for (const row of rows) {
    while (open > row.depth) {
      html.push('</ul></details></li>')
      open--
    }
    html.push('<li class="dept-node">', choose(row.id, row.name, counts.get(row.id) ?? 0))
    if (tree.children.has(row.id)) {
      html.push(`<details open><summary aria-label="${e(expand)} · ${e(row.name)}"></summary><ul>`)
      open++
    } else {
      html.push('</li>')
    }
  }
  html.push('</ul></details></li>'.repeat(open))
  return html.join('')
}
