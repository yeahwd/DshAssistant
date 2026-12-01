/** Validate selected slide objects and model changes before a presentation review. */
import { z } from 'zod'

const coordinate = z.number().int().nonnegative()
const dimension = z.number().int().positive()
const id = z.string().min(1).max(256)
const item = z.strictObject({
  id, slot: coordinate, kind: z.enum(['shape', 'image']), x: coordinate, y: coordinate, width: dimension, height: dimension,
  flipH: z.boolean(), text: z.string().nullable(), canFill: z.boolean(),
})
const selection = z.strictObject({ slide: coordinate, width: dimension, height: dimension, items: z.array(item).min(1) })
const patch = z.strictObject({
  id, x: coordinate.optional(), y: coordinate.optional(), width: dimension.optional(), height: dimension.optional(),
  text: z.string().min(1).regex(/^[^\r\n\t\uFFFC]+$/).optional(), flipH: z.boolean().optional(),
  accent: z.enum(['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']).optional(),
})
/** Drawing identity, type and editable properties within one editor grant. */
export type SlideItem = z.infer<typeof item>
/** The page and selected drawing properties sent to the model. */
export type SlideSelection = z.infer<typeof selection>
/** Only fields explicitly requested here may be applied to an existing drawing. */
export type SlidePatch = z.infer<typeof patch>

/**
 * Validate an owner-supplied selection before submitting it to the model.
 * @param json Selected objects from a single slide.
 * @param limit Configured maximum selection size.
 * @returns The validated set of drawings.
 */
export function parseSlideSelection(json: string, limit: number): SlideSelection {
  const selected = selection.parse(JSON.parse(json))
  const ids = new Set(selected.items.map(o => o.id)), slots = new Set(selected.items.map(o => o.slot))
  if (selected.items.length > limit || ids.size !== selected.items.length || slots.size !== ids.size) throw new Error('Invalid slide selection')
  return selected
}

/**
 * Reject unknown objects, ambiguous duplicate edits, unsupported properties and off-page bounds.
 * @param json Raw model reply.
 * @param selected Owner-selected drawing identities and original bounds.
 * @returns Canonical array of edits for confirmation.
 */
export function parseSlidePatches(json: string, selected: SlideSelection): string {
  const changes = z.array(patch).min(1).parse(JSON.parse(json))
  const seen = new Set<string>()
  for (const change of changes) {
    const object = selected.items.find(o => o.id === change.id)
    if (!object || seen.has(change.id) || Object.keys(change).length < 2) throw new Error('Invalid slide edit target')
    seen.add(change.id)
    if (change.text !== undefined && (object.kind !== 'shape' || object.text === null) ||
      change.flipH !== undefined && object.kind !== 'image' || change.accent && !object.canFill) throw new Error('Unsupported drawing edit')
    if ((change.x ?? object.x) + (change.width ?? object.width) > selected.width ||
      (change.y ?? object.y) + (change.height ?? object.height) > selected.height) throw new Error('Drawing crosses the page edge')
  }
  return JSON.stringify(changes)
}
