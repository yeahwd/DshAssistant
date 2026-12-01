/** Admission checks for editable spreadsheet packages and their saved copies. */
import { posix } from 'node:path'
import { unzipSync } from 'fflate'
import { SaxesParser } from 'saxes'

const supportedParts = [
  /^\[Content_Types\]\.xml$|^_rels\/\.rels$|^docProps\/(?:app|core)\.xml$/,
  /^xl\/(?:workbook|styles|sharedStrings|calcChain)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/theme\/theme\d+\.xml$/,
  /^xl\/(?:worksheets\/sheet|charts\/chart|drawings\/drawing)\d+\.xml$/,
  /^xl\/(?:worksheets\/_rels\/sheet|drawings\/_rels\/drawing)\d+\.xml\.rels$/,
]
const unsupportedTags = new Set([
  'extLst', 'oleObjects', 'controls', 'legacyDrawing', 'legacyDrawingHF', 'externalReferences', 'pivotCaches',
  'AlternateContent', 'sheetProtection', 'customSheetViews', 'webPublishItems',
])
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'

// These worksheet elements can be round-tripped by the bounded grid editor. Other structures require a fidelity policy.
const gridElements = new Set(('worksheet sheetPr tabColor outlinePr pageSetUpPr dimension sheetViews sheetView pane selection sheetFormatPr cols col sheetData row c f v is t r rPr rFont charset family b i strike outline shadow condense extend color sz u vertAlign scheme pageMargins pageSetup printOptions drawing headerFooter oddHeader oddFooter evenHeader evenFooter firstHeader firstFooter').split(' '))
const drawingElements = new Set(('wsDr absoluteAnchor oneCellAnchor twoCellAnchor from to pos ext row col rowOff colOff graphicFrame nvGraphicFramePr cNvPr cNvGraphicFramePr graphicFrameLocks xfrm off graphic graphicData chart clientData').split(' '))

/** Structure checked again before an engine export is offered for download. */
export interface WorkbookInventory { sheets: number; charts: number }

/**
 * Check ordinary XLSX files with worksheets, formatting and native charts.
 * @param bytes Complete source or export.
 * @param maxBytes Limit on combined uncompressed XML bytes.
 * @returns Worksheet and chart counts.
 */
export function inspectWorkbook(bytes: Uint8Array, maxBytes: number): WorkbookInventory {
  const names = new Set<string>()
  let expanded = 0
  const parts = unzipSync(bytes, { filter(part) {
    if (part.name.endsWith('/')) return false
    expanded += part.originalSize
    if (expanded > maxBytes || names.has(part.name) || !supportedParts.some(pattern => pattern.test(part.name))) throw new Error('Unsupported workbook package part')
    names.add(part.name)
    return true
  } })
  const inventory = { sheets: 0, charts: 0 }
  const workbookTypes = new Set<string>()
  const links = new Map<string, string>()
  const references: { part: string; id: string; kind: string }[] = []
  for (const [name, data] of Object.entries(parts)) {
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(data)
    const parser = new SaxesParser({ xmlns: true })
    const worksheet = /^xl\/worksheets\/sheet\d+\.xml$/.test(name)
    const drawing = /^xl\/drawings\/drawing\d+\.xml$/.test(name)
    let formula: string | undefined
    parser.on('doctype', () => { throw new Error('Unsupported workbook XML declaration') })
    parser.on('opentag', (node) => {
      const tag = node.local
      const attr = (key: string) => node.attributes[key]?.value
      if ((worksheet || drawing) && !node.uri.startsWith('http://schemas.openxmlformats.org/')) {
        throw new Error('Unsupported worksheet or drawing namespace')
      }
      if (unsupportedTags.has(tag) || (tag === 'workbookProtection' && Object.keys(node.attributes).length) ||
        (worksheet && !gridElements.has(tag)) || (drawing && !drawingElements.has(tag)) ||
        (tag === 'f' && attr('t') && attr('t') !== 'normal')) throw new Error('Unsupported workbook feature: ' + tag)
      if (name === '[Content_Types].xml') {
        const type = attr('ContentType') ?? ''
        if (/vba|macroenabled|externallink/i.test(type)) throw new Error('Unsupported workbook content type')
        if (tag === 'Override' && attr('PartName') === '/xl/workbook.xml') workbookTypes.add(type)
      }
      if (tag === 'Relationship') {
        const raw = attr('Target'), mode = attr('TargetMode'), id = attr('Id')
        if (!raw || (mode && mode !== 'Internal') || /^(?:[a-z][a-z0-9+.\-]*:|\/\/)/i.test(raw)) throw new Error('External workbook link')
        const target = posix.resolve('/', posix.dirname(posix.dirname(name)), raw).slice(1)
        if (!names.has(target) || !id || links.has(name + ':' + id)) throw new Error('Invalid workbook relationship')
        links.set(name + ':' + id, target)
      }
      if (tag === 'sheet' || tag === 'drawing' || tag === 'chart') {
        const id = Object.values(node.attributes).find(a =>
          a.local === 'id' && a.uri === 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')?.value
        if (id) references.push({ part: name, id, kind: tag })
      }
      if (tag === 'sheet' && name === 'xl/workbook.xml') inventory.sheets++
      if (tag === 'chart' && /^xl\/charts\/chart\d+\.xml$/.test(name)) inventory.charts++
      if (tag === 'f' || tag === 'definedName') formula = ''
    })
    function formulaText(text: string): void { if (formula !== undefined) formula += text }
    parser.on('text', formulaText)
    parser.on('cdata', formulaText)
    parser.on('closetag', (node) => {
      if (node.local !== 'f' && node.local !== 'definedName') return
      if (formula && /\[|\]|\||(?:WEBSERVICE|RTD|HYPERLINK)\s*\(/i.test(formula)) throw new Error('External workbook formula')
      formula = undefined
    })
    parser.write(xml).close()
  }
  const linked = new Set<string>()
  for (const ref of references) {
    const rel = posix.join(posix.dirname(ref.part), '_rels', posix.basename(ref.part) + '.rels')
    const target = links.get(rel + ':' + ref.id)
    const prefix = ref.kind === 'sheet' ? 'xl/worksheets/sheet' : ref.kind === 'drawing' ? 'xl/drawings/drawing' : 'xl/charts/chart'
    if (!target?.startsWith(prefix)) throw new Error('Unresolved worksheet or chart reference')
    linked.add(target)
  }
  if (Array.from(names).some(name => /^xl\/(?:worksheets\/sheet|drawings\/drawing|charts\/chart)\d+\.xml$/.test(name) && !linked.has(name))) throw new Error('Detached workbook part')
  if (workbookTypes.size !== 1 || !workbookTypes.has(xlsxType) || !names.has('_rels/.rels') || !names.has('xl/_rels/workbook.xml.rels') || !inventory.sheets ||
    !Array.from(names).some(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))) throw new Error('Expected an XLSX workbook')
  return inventory
}
