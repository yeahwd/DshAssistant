/** Validate editable presentation parts on source delivery and signed publication. */
import { unzipSync, strFromU8 } from 'fflate'
import { SaxesParser } from 'saxes'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'

const slidePart = /^ppt\/slides\/slide\d+\.xml$/
const formats = /^ppt\/(?:presentation|presProps|viewProps|tableStyles)\.xml$/
const drawingFolders = ['slides/slide', 'slideLayouts/slideLayout', 'slideMasters/slideMaster', 'theme/theme',
  'notesMasters/notesMaster', 'notesSlides/notesSlide']
const objects = new RegExp('^ppt/(?:' + drawingFolders.join('|') + ')\\d+\\.xml$')
const metadata = /^(?:\[Content_Types\]\.xml|docProps\/(?:app|core)\.xml|docProps\/thumbnail\.(?:jpe?g|png))$/
const printer = /^ppt\/printerSettings\/printerSettings\d+\.bin$/
const media = /^ppt\/media\/[\w.-]+\.(?:png|jpg|jpeg|gif)$/i
const mainType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'

interface Drawings { shapes: number; pictures: number }
/** Editable drawings keyed by the presentation’s persistent slide IDs. */
export interface SlideInventory { pages: Map<string, Drawings>; printerSettings: Map<string, string> }

/**
 * Inspect bounded OPC parts and resolve presentation slide relationships.
 * @param bytes Complete PPTX package.
 * @param limit Combined expanded byte limit.
 * @returns Count of pages and editable drawings.
 */
export function inspectPresentation(bytes: Uint8Array, limit: number): SlideInventory {
  let expanded = 0
  const names = new Set<string>()
  const parts = unzipSync(bytes, { filter(entry) {
    if (entry.name.endsWith('/')) return false
    const name = entry.name
    const owner = name.replace(/(^|\/)_rels\//, '$1').replace(/\.rels$/, '')
    expanded += entry.originalSize
    const allowed = formats.test(name) || objects.test(name) || metadata.test(name) || media.test(name) || printer.test(name) ||
      (name.endsWith('.rels') && (name === '_rels/.rels' || formats.test(owner) || objects.test(owner)))
    if (expanded > limit || names.has(name) || !allowed) throw new Error('Unsupported presentation part')
    names.add(name)
    return name.endsWith('.xml') || name.endsWith('.rels') || printer.test(name)
  } })
  const inventory: SlideInventory = { pages: new Map(), printerSettings: new Map() }
  const drawings = new Map<string, Drawings>()
  const refs = new Map<string, string>(), slideIds = new Map<string, string>(), targets = new Set<string>()
  const types = new Set<string>()
  for (const [name, data] of Object.entries(parts)) {
    if (printer.test(name)) {
      inventory.printerSettings.set(name, createHash('sha256').update(data).digest('hex'))
      continue
    }
    const page = { shapes: 0, pictures: 0 }
    if (slidePart.test(name)) drawings.set(name, page)
    const parser = new SaxesParser({ xmlns: true })
    parser.on('doctype', () => { throw new Error('Unexpected XML declaration') })
    parser.on('opentag', (node) => {
      const attr = (key: string) => node.attributes[key]?.value
      if (name === '[Content_Types].xml') {
        const type = attr('ContentType') ?? ''
        if (/macroenabled|vba|activex|oleobject/i.test(type)) throw new Error('Unsupported presentation content')
        if (attr('PartName') === '/ppt/presentation.xml') types.add(type)
      }
      if (name.endsWith('.rels') && node.local === 'Relationship') {
        const raw = attr('Target'), id = attr('Id')
        if (!id || !raw || (attr('TargetMode') ?? 'Internal') !== 'Internal' || /^(?:[a-z][a-z0-9+.\-]*:|\/\/)/i.test(raw)) throw new Error('External presentation relationship')
        const path = posix.resolve('/', posix.dirname(posix.dirname(name)), raw).slice(1)
        if (!names.has(path) || refs.has(name + ':' + id)) throw new Error('Invalid presentation relationship')
        refs.set(name + ':' + id, path)
      }
      if (name === 'ppt/presentation.xml' && node.local === 'sldId') {
        const ref = Object.values(node.attributes).find(a => a.local === 'id' && a.uri.endsWith('/relationships'))?.value
        const id = attr('id')
        if (!ref || targets.has(ref) || !id || slideIds.has(id)) throw new Error('Invalid slide identity')
        slideIds.set(id, ref); targets.add(ref)
      }
      if (slidePart.test(name) && node.uri === 'http://schemas.openxmlformats.org/presentationml/2006/main') {
        if (node.local === 'sp') page.shapes++
        if (node.local === 'pic') page.pictures++
      }
    })
    parser.write(strFromU8(data)).close()
  }
  const linked = new Set([...targets].map(id => refs.get('ppt/_rels/presentation.xml.rels:' + id)))
  if (types.size !== 1 || !types.has(mainType) || !slideIds.size || !names.has('_rels/.rels') ||
    linked.size !== slideIds.size || [...linked].some(name => !name || !slidePart.test(name)) ||
    [...names].some(name => slidePart.test(name) && !linked.has(name))) throw new Error('Expected a complete editable PPTX')
  for (const [id, ref] of slideIds) {
    const page = drawings.get(refs.get('ppt/_rels/presentation.xml.rels:' + ref) ?? '')
    if (!page) throw new Error('Missing slide drawings')
    inventory.pages.set(id, page)
  }
  return inventory
}

/**
 * Require the original editable content on each source slide before publishing a signed file.
 * @param original Inventory captured when the source was opened.
 * @param saved Inventory from the editor's save callback.
 */
export function checkPresentationSave(original: SlideInventory, saved: SlideInventory): void {
  for (const [id, source] of original.pages) {
    const page = saved.pages.get(id)
    if (!page || page.shapes < source.shapes || page.pictures < source.pictures) throw new Error('Missing slide or editable drawing')
  }
  for (const [path, digest] of original.printerSettings) {
    if (saved.printerSettings.get(path) !== digest) throw new Error('Changed presentation printer settings')
  }
}
