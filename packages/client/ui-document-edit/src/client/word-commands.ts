/** Standalone functions serialized by ONLYOFFICE's Automation connector into its editor context. */
interface Paragraph {
  ToJSON(numbering: boolean, styles: boolean): string
  GetElementsCount(): number
  GetElement(index: number): { GetClassType(): string; GetRange?(start: number, end: number): Range; GetText?(): string } | null
  GetAllDrawingObjects(): object[]
}
interface Range {
  GetText(): string
  GetStartPos(): number
  GetEndPos(): number
  GetAllParagraphs(): Paragraph[]
  AddBookmark(name: string): boolean
}
interface Bookmark { GetText(): string; GetRange(): Range; SetText(value: string): boolean; Delete(): boolean }
declare const Api: { GetDocument(): { GetRangeBySelect(): Range | null; GetBookmark(name: string): Bookmark | null } }
declare const Asc: { scope: { name: string; before?: string; after?: string; paragraph?: string } }

/** Text and paragraph revision for the bookmarked selection. */
export interface WordSelection { before: string; start: number; end: number; paragraph: string }

/**
 * Anchor one continuous text selection inside a paragraph or table cell.
 * @returns Selection evidence, or null when the editor cannot anchor it.
 */
export function captureWord(): WordSelection | null {
  const doc = Api.GetDocument()
  const range = doc.GetRangeBySelect()
  if (!range || range.GetAllParagraphs().length !== 1) return null
  const before = range.GetText()
  const start = range.GetStartPos()
  const end = range.GetEndPos()
  if (!before.trim() || /[\r\n\t\ufffc]/.test(before) || start >= end || doc.GetBookmark(Asc.scope.name)) return null
  const target = range.GetAllParagraphs()[0]
  if (!target || target.GetAllDrawingObjects().length) return null
  let singleRun = false
  for (let index = 0; index < target.GetElementsCount(); index++) {
    const element = target.GetElement(index)
    const span = element?.GetClassType() === 'run' && element.GetText && element.GetRange?.(0, element.GetText().length)
    if (span && span.GetStartPos() <= start && end <= span.GetEndPos()) { singleRun = true; break }
  }
  if (!singleRun) return null
  if (!range.AddBookmark(Asc.scope.name)) return null
  const bookmark = doc.GetBookmark(Asc.scope.name)
  const paragraph = bookmark?.GetRange().GetAllParagraphs()[0]
  if (!bookmark || !paragraph || bookmark.GetText() !== before) {
    bookmark?.Delete()
    return null
  }
  return { before, start, end, paragraph: paragraph.ToJSON(true, true) }
}

/**
 * Compare and replace within one engine command, independently of the current caret.
 * @returns Whether the reviewed bookmark still matches and the engine applied the edit.
 */
export function acceptWord(): boolean {
  const mark = Api.GetDocument().GetBookmark(Asc.scope.name)
  if (!mark || mark.GetText() !== Asc.scope.before || mark.GetRange().GetAllParagraphs()[0]?.ToJSON(true, true) !== Asc.scope.paragraph ||
    typeof Asc.scope.after !== 'string' || !mark.SetText(Asc.scope.after)) return false
  mark.Delete()
  return true
}

/** Release a review bookmark while keeping its text. */
export function discardWord(): void {
  Api.GetDocument().GetBookmark(Asc.scope.name)?.Delete()
}
