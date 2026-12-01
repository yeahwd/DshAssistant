/** Selection review inside a controlled Word editor context. */
import { expect, it, vi, afterEach } from 'vitest'
import { acceptWord, captureWord, discardWord } from '../src/client/word-commands.ts'

afterEach(() => vi.unstubAllGlobals())
it('revises only the anchored duplicate and rejects a changed paragraph', () => {
  const paragraphs = ['same', 'same']
  let split = false
  let selected = 1, marked: number | undefined
  const range = (at: number) => ({
    GetText: () => paragraphs[at], GetStartPos: () => 8, GetEndPos: () => 12,
    GetAllParagraphs: () => [{ ToJSON: () => JSON.stringify(paragraphs[at]), GetAllDrawingObjects: () => [], GetElementsCount: () => 1,
      GetElement: () => ({ GetClassType: () => 'run', GetText: () => 'same', GetRange: () => ({ GetStartPos: () => 8, GetEndPos: () => split ? 10 : 12 }) }) }],
    AddBookmark: () => { marked = at; return true },
  })
  const doc = { GetRangeBySelect: () => range(selected), GetBookmark: () => marked === undefined ? null : {
    GetText: () => paragraphs[marked!], GetRange: () => range(marked!),
    SetText: (value: string) => { paragraphs[marked!] = value; return true }, Delete: () => { marked = undefined },
  } }
  vi.stubGlobal('Api', { GetDocument: () => doc })
  const scope = { name: 'test', before: '', after: 'change', paragraph: '' }
  vi.stubGlobal('Asc', { scope })
  Object.assign(scope, captureWord())
  selected = 0
  expect(acceptWord()).toBe(true)
  expect(paragraphs).toEqual(['same', 'change'])
  Object.assign(scope, captureWord())
  paragraphs[0] = 'concurrent'
  expect(acceptWord()).toBe(false)
  discardWord()
  expect(paragraphs).toEqual(['concurrent', 'change'])
  expect(marked).toBeUndefined()
  split = true
  expect(captureWord()).toBeNull()
})
