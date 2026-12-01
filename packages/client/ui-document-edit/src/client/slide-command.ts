/** Single serialized Automation API command for primary and disposable presentation editors. */
import type { SlideItem, SlidePatch, SlideSelection } from '@deepseek-ai/dsh-document-edit/types'

interface Fill { ToJSON(): string }
interface Run { GetClassType(): string; GetText(): string; ClearContent(): boolean; AddText(text: string): void }
interface Paragraph { GetClassType(): string; GetElementsCount(): number; GetElement(i: number): Run | null }
interface Shape {
  GetInternalId(): string
  GetClassType(): string
  GetPosX(): number
  GetPosY(): number
  GetWidth(): number
  GetHeight(): number
  GetFlipH(): boolean
  GetFill?(): Fill | null
  ToJSON(): string
  GetDocContent?(): { GetElementsCount(): number; GetElement(i: number): Paragraph | null } | null
  SetPosition(x: number, y: number): void
  SetSize(width: number, height: number): void
  SetFlipH(value: boolean): void
  SetFill(fill: Fill): void
}
interface Slide {
  GetSlideIndex(): number
  GetWidth(): number
  GetHeight(): number
  GetAllDrawings(): Shape[]
  ToJSON(layout: boolean, master: boolean, layouts: boolean, styles: boolean): string
  Select(): void
}
declare const Api: {
  GetPresentation(): {
    GetCurrentSlide(): Slide
    GetSlidesCount(): number
    GetSlideByIndex(i: number): Slide | null
    AddSlide(s: Slide): void
  }
  GetSelection(): { GetShapes(): Shape[] }
  FromJSON(json: string): Slide | Fill
  CreateSchemeColor(accent: string): object
  CreateSolidFill(color: object): Fill
}
/** The slide image source stays inside the two editor windows. Only selected properties go to the model. */
export interface SlideCapture { selected: SlideSelection; page: string }
/** Previous and confirmed properties for reversing only the approved fields. */
export interface SlideUndo { patch: SlidePatch; before: SlideItem; after: SlideItem; oldFill: string | null; newFill: string | null }
/** The preview grant can render a staged page but cannot publish it. */
export type SlideAction = { action: 'capture'; maxElements: number; maxBytes: number }
  | { action: 'preview' | 'accept'; capture: SlideCapture; edits: SlidePatch[] }
  | { action: 'undo'; slide: number; changes: SlideUndo[] }
/** Conflicts precede writes; uncertain results require inspection of the working copy. */
export type SlideResult = { kind: 'captured'; capture: SlideCapture } | { kind: 'applied'; changes: SlideUndo[] }
  | { kind: 'previewed' | 'restored' | 'conflict' | 'unsupported' | 'uncertain' }
declare const Asc: { scope: SlideAction }

/**
 * Stage a full slide in an isolated editor, or apply guarded changes to its original editable objects.
 * @returns Selection, verified edit receipt or an explicit refusal.
 */
export function slideCommand(): SlideResult {
  const req = Asc.scope, deck = Api.GetPresentation()
  function textRun(shape: Shape): Run | null {
    const doc = shape.GetDocContent?.()
    if (doc?.GetElementsCount() !== 1) return null
    const p = doc.GetElement(0)
    if (p?.GetClassType() !== 'paragraph' || p.GetElementsCount() !== 1) return null
    const run = p.GetElement(0)
    if (run?.GetClassType() !== 'run' || !run.GetText() || /[\r\n\t\uFFFC]/.test(run.GetText())) return null
    return run
  }
  function state(shape: Shape, slot: number): SlideItem | null {
    const kind = shape.GetClassType()
    if (kind !== 'shape' && kind !== 'image') return null
    let canFill = false
    if (kind === 'shape' && shape.GetFill?.()) {
      const direct = JSON.parse(shape.ToJSON()) as { spPr?: { fill?: object | null } }
      canFill = !!direct.spPr?.fill
    }
    return { id: shape.GetInternalId(), slot, kind, x: Math.round(shape.GetPosX()), y: Math.round(shape.GetPosY()),
      width: Math.round(shape.GetWidth()), height: Math.round(shape.GetHeight()), flipH: shape.GetFlipH(),
      text: kind === 'shape' ? textRun(shape)?.GetText() ?? null : null, canFill }
  }
  function matches(current: SlideItem, expected: SlideItem, patch: SlidePatch): boolean {
    return current.id === expected.id && current.kind === expected.kind &&
      (patch.x === undefined || current.x === expected.x) && (patch.y === undefined || current.y === expected.y) &&
      (patch.width === undefined || current.width === expected.width) &&
      (patch.height === undefined || current.height === expected.height) &&
      (patch.text === undefined || current.text === expected.text) && (patch.flipH === undefined || current.flipH === expected.flipH)
  }
  if (req.action === 'capture') {
    const slide = deck.GetCurrentSlide(), drawings = slide.GetAllDrawings(), selected = Api.GetSelection().GetShapes()
    if (!selected.length || selected.length > req.maxElements) return { kind: 'unsupported' }
    const items: SlideItem[] = []
    for (const obj of selected) {
      const slot = drawings.findIndex(d => d.GetInternalId() === obj.GetInternalId())
      const value = state(obj, slot)
      if (slot < 0 || !value || items.some(o => o.id === value.id)) return { kind: 'unsupported' }
      items.push(value)
    }
    const page = slide.ToJSON(true, true, false, true)
    if (!page || new TextEncoder().encode(page).length > req.maxBytes) return { kind: 'unsupported' }
    return { kind: 'captured', capture: { page, selected: { slide: slide.GetSlideIndex(), width: slide.GetWidth(), height: slide.GetHeight(), items } } }
  }

  const preview = req.action === 'preview'
  const slide = preview ? Api.FromJSON(req.capture.page) as Slide
    : deck.GetSlideByIndex(req.action === 'undo' ? req.slide : req.capture.selected.slide)
  if (!slide || typeof slide.GetAllDrawings !== 'function') return { kind: 'conflict' }
  if (req.action === 'accept' && slide.ToJSON(true, true, false, true) !== req.capture.page) return { kind: 'conflict' }
  const objects = slide.GetAllDrawings()
  const changes: SlideUndo[] = []
  const targets: { shape: Shape; desired: SlidePatch; fill: Fill | null; before: SlideItem; original: SlidePatch }[] = []
  const patches = req.action === 'undo' ? req.changes.map(c => c.patch) : req.edits
  for (const patch of patches) {
    const undo = req.action === 'undo' ? req.changes.find(c => c.patch.id === patch.id) : undefined
    const expected = req.action === 'undo' ? undo?.after : req.capture.selected.items.find(i => i.id === patch.id)
    if (!expected) return { kind: 'conflict' }
    const shape = preview ? objects[expected.slot] : objects.find(o => o.GetInternalId() === expected.id)
    if (!shape) return { kind: 'conflict' }
    const before = state(shape, expected.slot)
    if (!before || !matches(before, { ...expected, id: preview ? before.id : expected.id }, patch)) return { kind: 'conflict' }
    let fill: Fill | null = null
    const desired = { ...patch }
    if (undo) {
      if (patch.text !== undefined && undo.before.text !== null) desired.text = undo.before.text
      for (const k of ['x', 'y', 'width', 'height'] as const) if (patch[k] !== undefined) desired[k] = undo.before[k]
      if (patch.flipH !== undefined) desired.flipH = undo.before.flipH
      if (patch.accent) {
        if (!undo.oldFill || shape.GetFill?.()?.ToJSON() !== undo.newFill) return { kind: 'conflict' }
        fill = Api.FromJSON(undo.oldFill) as Fill
      }
    } else if (patch.accent) fill = Api.CreateSolidFill(Api.CreateSchemeColor(patch.accent))
    if (desired.text !== undefined && !textRun(shape) || desired.accent && (!fill || !shape.GetFill?.())) return { kind: 'unsupported' }
    targets.push({ shape, desired, before, fill, original: patch })
  }
  if (preview) {
    const count = deck.GetSlidesCount()
    deck.AddSlide(slide)
    if (deck.GetSlidesCount() !== count + 1 || slide.GetSlideIndex() !== count) return { kind: 'unsupported' }
  }
  try {
    for (const { shape, desired, before, original, fill } of targets) {
      const oldFill = fill ? shape.GetFill?.()?.ToJSON() ?? null : null
      if (desired.text !== undefined) {
        const run = textRun(shape)
        if (!run?.ClearContent()) return { kind: 'uncertain' }
        run.AddText(desired.text)
      }
      if (desired.x !== undefined || desired.y !== undefined) shape.SetPosition(desired.x ?? before.x, desired.y ?? before.y)
      if (desired.width !== undefined || desired.height !== undefined) {
        shape.SetSize(desired.width ?? before.width, desired.height ?? before.height)
      }
      if (desired.flipH !== undefined) shape.SetFlipH(desired.flipH)
      if (fill) shape.SetFill(fill)
      const after = state(shape, before.slot), newFill = fill ? shape.GetFill?.()?.ToJSON() ?? null : null
      const wanted = { ...before, x: desired.x ?? before.x, y: desired.y ?? before.y, width: desired.width ?? before.width,
        height: desired.height ?? before.height, text: desired.text ?? before.text, flipH: desired.flipH ?? before.flipH }
      if (!after || !matches(after, wanted, desired) || fill && newFill !== fill.ToJSON()) {
        return { kind: 'uncertain' }
      }
      changes.push({ patch: original, before, after, oldFill, newFill })
    }
    if (preview) {
      slide.Select()
      return { kind: deck.GetCurrentSlide().GetSlideIndex() === slide.GetSlideIndex() ? 'previewed' : 'unsupported' }
    }
    return req.action === 'undo' ? { kind: 'restored' } : { kind: 'applied', changes }
  } catch { return { kind: 'uncertain' } }
}
