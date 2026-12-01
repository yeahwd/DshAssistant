/** Test transport for the Automation API. Its in-memory paragraphs do not read or export DOCX. */
window.DocsAPI = {
  DocEditor: class {
    constructor(id, config) {
      this.events = config.events
      const container = document.getElementById(id)
      const blocks = ['RED', 'RED'].map(value => {
        const input = document.createElement('input')
        input.value = value
        container.appendChild(input)
        return input
      })
      this.blocks = blocks
      let anchored, selection = 1
      for (const [at, block] of blocks.entries()) block.onfocus = () => { selection = at }
      function range(at) {
        const start = at * 5
        return {
          GetText: () => blocks[at].value, GetStartPos: () => start, GetEndPos: () => start + blocks[at].value.length,
          GetAllParagraphs: () => [{ ToJSON: () => JSON.stringify(blocks[at].value), GetAllDrawingObjects: () => [], GetElementsCount: () => 1,
            GetElement: () => ({ GetClassType: () => 'run', GetText: () => blocks[at].value, GetRange: () => range(at) }) }],
          AddBookmark(name) { anchored = { at, name }; return true },
        }
      }
      this.api = { GetDocument: () => ({
        GetRangeBySelect: () => range(selection),
        GetBookmark(name) {
          if (anchored?.name !== name) return null
          const at = anchored.at
          return { GetText: () => blocks[at].value, GetRange: () => range(at), SetText(value) { blocks[at].value = value; return true }, Delete() { anchored = undefined } }
        },
      }) }
      setTimeout(() => this.events.onDocumentReady(), 0)
    }
    createConnector() {
      return {
        callCommand: (operation, callback) => {
          // The vendor runs the application's standalone function in an editor context.
          const command = new Function('Api', 'Asc', 'return (' + operation.toString() + ')()')
          const respond = () => callback(command(this.api, window.Asc))
          if (document.body.hasAttribute('data-hold-word-command')) {
            document.body.removeAttribute('data-hold-word-command')
            document.addEventListener('release-word-command', respond, { once: true })
          } else respond()
        },
        disconnect() {},
      }
    }
    downloadAs(format) { this.events.onDownloadAs({ data: { fileType: format, url: 'https://word.s17.invalid/exports/working-copy.docx' } }) }
    destroyEditor() { this.blocks.forEach(input => input.remove()) }
  },
}
