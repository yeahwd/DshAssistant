/** Per-tab draft recovery. File access must be revalidated before a draft is shown. */
export interface SavedDraft { version: string; text: string }

/**
 * Read a draft after authorizing access to its file.
 * @param address Session-qualified resource URL.
 * @returns The tab's last unsaved draft, when available.
 */
export function readDraft(address: string): SavedDraft | undefined {
  try {
    const item = sessionStorage.getItem('dsh.markdown-draft.v1:' + address)
    if (item === null) return
    const value: unknown = JSON.parse(item)
    if (typeof value === 'object' && value !== null && 'version' in value && typeof value.version === 'string'
      && 'text' in value && typeof value.text === 'string') return { version: value.version, text: value.text }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error
  }
  return undefined
}

/**
 * Update the browser tab’s recoverable draft.
 * @param address Session-qualified resource URL.
 * @param draft Unsaved text or null to clear it.
 * @returns Whether browser storage accepted the update.
 */
export function storeDraft(address: string, draft: SavedDraft | null): boolean {
  try {
    const key = 'dsh.markdown-draft.v1:' + address
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft))
    else sessionStorage.removeItem(key)
    return true
  } catch (error) {
    if (!(error instanceof DOMException)) throw error
    return false
  }
}
