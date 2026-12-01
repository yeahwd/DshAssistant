/** Source and export package validation. */
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
import { checkPackage } from '../src/index.ts'

it('recognizes actual Word package parts without expanding document contents', () => {
  const fixture = readFileSync(new URL('../../../../scripts/fixtures/office-render/color-blocks.docx', import.meta.url))
  expect(() =>{  checkPackage(fixture) }).not.toThrow()
  expect(() =>{  checkPackage(strToU8('%PDF')) }).toThrow()
  expect(() =>{  checkPackage(zipSync({ 'word/document.xml': strToU8('alone') })) }).toThrow()
})
