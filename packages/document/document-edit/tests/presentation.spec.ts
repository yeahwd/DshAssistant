/** A presentation proposal can change only the properties of selected, supported objects. */
import { expect, it } from 'vitest'
import { parseSlidePatches, parseSlideSelection } from '../src/presentation.ts'

const title = { id: 'title', slot: 0, kind: 'shape' as const, x: 2, y: 2, width: 30, height: 10, text: 'Plan', flipH: false, canFill: true }
const picture = { ...title, id: 'image', slot: 1, kind: 'image' as const, text: null, canFill: false }
const selection = { slide: 1, width: 100, height: 60, items: [title, picture] }
it('preserves independent text, theme, geometry and image edits', () => {
  const cells = [{ id: title.id, text: 'Approved', accent: 'accent3' }, { id: picture.id, x: 40, flipH: true }]
  expect(parseSlideSelection(JSON.stringify(selection), 2)).toEqual(selection)
  expect(JSON.parse(parseSlidePatches(JSON.stringify(cells), selection))).toEqual(cells)
})
it.each([[title, title], [title, { ...picture, slot: 0 }], []])('refuses ambiguous or empty captures', (...items) => {
  expect(() => parseSlideSelection(JSON.stringify({ ...selection, items }), 3)).toThrow()
})
it('limits the size of a multi-selection', () => {
  expect(() => parseSlideSelection(JSON.stringify(selection), 1)).toThrow()
})
it.each([
  [{ id: 'other', x: 0 }], [{ id: 'title', text: 'one' }, { id: 'title', text: 'two' }], [{ id: 'title' }],
  [{ id: 'image', text: 'Flatten' }], [{ id: 'image', accent: 'accent1' }], [{ id: 'title', flipH: true }],
  [{ id: 'title', x: 71 }], [{ id: 'title', y: -1 }], [{ id: 'image', url: 'other' }], [{ id: 'title', text: 'line\nbreak' }],
])('rejects unsupported properties, ambiguous targets and clipped coordinates', (...patches) => {
  expect(() => parseSlidePatches(JSON.stringify(patches), selection)).toThrow()
})
