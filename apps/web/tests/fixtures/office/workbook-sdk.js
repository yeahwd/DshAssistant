/** Controlled in-memory worksheet for browser interaction; file delivery is exercised by the Host. */
window.DocsAPI = {
  DocEditor: class {
    constructor(id, config) {
      if (config.documentType !== 'cell' || config.document.fileType !== 'xlsx') throw new Error('Expected a spreadsheet')
      const root = document.getElementById(id)
      root.dataset.grant = JSON.stringify({ key: config.document.key, source: config.document.url, callback: config.editorConfig.callbackUrl })
      root.innerHTML = '<label>Cell B2<input type="number" value="3"></label><label>Worksheet<input value="Budget"></label><output></output><button>Move selection</button>'
      const [number, title] = root.querySelectorAll('input')
      const output = root.querySelector('output')
      const names = new Map()
      let formula = '=B2*$B$4'
      let moved = false
      let selectedChart = ''
      const value = () => Number(number.value) * 4 + (formula.endsWith('+2') ? 2 : 0)
      const update = () => { output.textContent = JSON.stringify([Number(number.value), formula, value(), value() + 1, selectedChart]) }
      number.oninput = update
      root.querySelector('button').onclick = () => { moved = !moved }
      const sheet = {
        GetDefName: name => names.get(name) ?? null,
        GetName: () => title.value,
        GetSelection: () => moved ? other : target,
        GetAllCharts: () => [{ GetName: () => 'Budget totals', Select() { selectedChart = 'Budget totals'; update() } }],
      }
      const target = {
        GetAreas: () => ({ GetCount: () => 1 }), GetCellsCount: () => 2, GetRowsCount: () => 1, GetColumnsCount: () => 2,
        GetAddress: () => '$B$2:$C$2', GetWorksheet: () => sheet,
        GetCells(row, column) {
          if (row !== 1 || ![1,2].includes(column)) throw new Error('Outside range')
          return { MergeArea: { GetCellsCount: () => 1 }, GetNumberFormat: () => '0.00', GetValue: () => column === 1 ? Number(number.value) : value(),
            GetFormula: () => column === 1 ? number.value : formula }
        },
        SetValue(rows) { number.value = String(rows[0][0]); formula = rows[0][1]; return true },
      }
      const other = { ...target, GetAddress: () => '$D$8:$E$8' }
      this.api = {
        GetActiveSheet: () => sheet, Calculate() { update(); return true },
        AddDefName(name, ref) {
          if (names.has(name) || !ref.endsWith(target.GetAddress())) return false
          names.set(name, { GetRefersToRange: () => target, GetRefersTo: () => title.value + '!' + target.GetAddress(), Delete: () => names.delete(name) })
          return true
        },
        GetDefName: name => names.get(name) ?? null,
      }
      update()
      setTimeout(() => config.events.onDocumentReady(), 0)
    }
    createConnector() {
      return {
        callCommand: (fn, receive) => {
          const run = new Function('Api', 'Asc', 'return (' + fn.toString() + ')()')
          const emit = () => receive(run(this.api, window.Asc))
          if (document.body.hasAttribute('data-pause')) {
            document.body.removeAttribute('data-pause')
            document.addEventListener('resume-sheet', emit, { once: true })
          } else emit()
        },
        disconnect() {},
      }
    }
    destroyEditor() {}
  },
}
