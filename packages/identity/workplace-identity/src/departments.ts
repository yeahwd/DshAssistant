/** A missing parent identifies a department directly under its company. */
export interface Department {
  id: string
  name: string
  parentId?: string | undefined
  leader?: string | undefined
}

/** Company-local departments in preorder, with sibling lists keyed by parent department. */
export interface DepartmentIndex {
  byId: ReadonlyMap<string, Department & { path: string; depth: number }>
  children: ReadonlyMap<string, readonly Department[]>
}

/** Index a company's departments in display order and resolve paths without recursive calls.
 * @param departments Current company departments in creation order.
 * @returns Reachable departments, their paths, and an index of immediate children by parent.
 */
export function indexDepartments(departments: readonly Department[]): DepartmentIndex {
  const children = new Map<string, Department[]>()
  for (const row of departments) {
    const parent = row.parentId ?? ''
    const siblings = children.get(parent)
    if (siblings) siblings.push(row)
    else children.set(parent, [row])
  }
  const byId = new Map<string, Department & { path: string; depth: number }>()
  const pending = (children.get('') ?? []).toReversed()
  while (pending.length) {
    const row = pending.pop()
    if (!row || byId.has(row.id)) continue
    const parent = row.parentId ? byId.get(row.parentId) : undefined
    byId.set(row.id, { ...row, path: parent ? parent.path + ' / ' + row.name : row.name, depth: parent ? parent.depth + 1 : 0 })
    const nested = children.get(row.id)
    if (nested) for (const child of nested.toReversed()) pending.push(child)
  }
  return { byId, children }
}

/** Collect the selected department and all descendants in the same company.
 * @param tree Index of the selected company.
 * @param id Department at the top of the selection.
 * @returns IDs included when browsing this branch or excluded as destinations for a move.
 */
export function departmentBranch(tree: DepartmentIndex, id: string): Set<string> {
  const included = new Set<string>()
  for (const row of tree.byId.values()) {
    if (row.id === id || (row.parentId && included.has(row.parentId))) included.add(row.id)
  }
  return included
}
