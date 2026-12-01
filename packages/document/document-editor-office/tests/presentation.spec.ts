/** Editable slide and picture presence is checked on signed publication. */
import { readFileSync } from 'node:fs'
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { checkPresentationSave, inspectPresentation } from '../src/presentation.ts'

const bytes = readFileSync(new URL('../../../../scripts/fixtures/office-edit/plan.pptx', import.meta.url))
const max = 1048576
it('counts editable objects on linked slides and limits expansion', () => {
  expect([...inspectPresentation(bytes, max).pages.values()]).toEqual([{ shapes: 2, pictures: 1 }, { shapes: 2, pictures: 1 }])
  expect(() => inspectPresentation(bytes, 64)).toThrow()
})
it.each([
  ['ppt/vbaProject.bin', '', 'macro'], ['ppt/embeddings/object1.bin', '', 'object'],
  ['ppt/_rels/presentation.xml.rels', 'Target=', 'TargetMode="External" Target='],
  ['ppt/_rels/presentation.xml.rels', 'slides/slide2.xml', 'slides/missing.xml'],
  ['[Content_Types].xml', 'presentationml.presentation.main+xml', 'ms-powerpoint.presentation.macroEnabled.main+xml'],
])('refuses unsupported components or missing targets in %s', (path, token, replacement) => {
  const parts = unzipSync(bytes)
  const content = parts[path] ? strFromU8(parts[path]) : ''
  if (token) expect(content).toContain(token)
  parts[path] = strToU8(content.replace(token, replacement))
  expect(() => inspectPresentation(zipSync(parts), max)).toThrow()
})

it('rejects moving an original slide’s only picture to another page on export', () => {
  const original = inspectPresentation(bytes, max)
  const saved = inspectPresentation(bytes, max)
  const [first, second] = saved.pages.values()
  if (!first || !second) throw new Error('Expected two fixture pages')
  first.pictures--
  second.pictures++
  expect(() => { checkPresentationSave(original, saved) }).toThrow('Missing slide or editable drawing')
})
