/** Each working copy owns its SDK window, connector scope and download events. */
import type { WordLaunch } from '@deepseek-ai/dsh-document-edit/types'

interface Connector {
  callCommand<T>(command: () => T, callback: (result: T) => void): void
  disconnect(): void
}
interface Editor {
  createConnector(): Connector | null
  downloadAs(format: string): void
  destroyEditor(): void
}
interface Bridge extends Window {
  DocsAPI?: { DocEditor: new (target: string, config: object) => Editor }
  Asc?: { scope: object }
}

/** Active engine handle. Its commands are scoped to this editor iframe. */
export interface WordEngine {
  command<T>(scope: object, operation: () => T): Promise<T>
  download(): void
}

/**
 * Mount the trusted deployment's SDK and dispose its resources on cancellation.
 * @param frame Isolated SDK window for this tab.
 * @param launch Host-issued configuration.
 * @param signal Editor tab lifetime.
 * @param onReady Report a connected Automation API.
 * @param onFailure Report unconfirmed engine state.
 * @param onDownload Report an export from the configured origin.
 */
export function mountWord(frame: HTMLIFrameElement, launch: WordLaunch, signal: AbortSignal, onReady: (engine: WordEngine) => void,
  onFailure: () => void, onDownload: (url: string) => void): void {
  const win: Bridge | null = frame.contentWindow
  const doc = frame.contentDocument
  if (!win || !doc) throw new Error('Word editor window unavailable')
  const mount = doc.createElement('div')
  mount.id = 'word-editor'
  doc.body.replaceChildren(mount)
  doc.body.style.cssText = 'margin:0;height:100vh'
  let editor: Editor | undefined
  let connector: Connector | null = null
  let busy = false
  let valid = true
  function failed(): void {
    if (!valid || signal.aborted) return
    valid = false
    onFailure()
  }
  const timeout = Math.min(launch.expiresAt - Date.now(), 2147483647)
  const expiry = window.setTimeout(failed, timeout)
  const loading = window.setTimeout(failed, launch.requestTimeoutMs)
  const script = doc.createElement('script')
  script.src = launch.editorOrigin + '/web-apps/apps/api/documents/api.js'
  script.referrerPolicy = 'no-referrer'
  script.onerror = failed
  script.onload = () => {
    if (signal.aborted || !valid) return
    try {
      if (!win.DocsAPI) throw new Error('Document editor SDK unavailable')
      editor = new win.DocsAPI.DocEditor(mount.id, { ...JSON.parse(launch.configJson) as Record<string, unknown>, width: '100%', height: '100%', events: {
        onDocumentReady() {
          if (!valid || signal.aborted || !editor) return
          try {
            connector = editor.createConnector()
            if (typeof connector?.callCommand !== 'function') throw new Error('Automation unavailable')
            clearTimeout(loading)
            onReady({
              command<T>(scope: object, operation: () => T): Promise<T> {
                if (!valid || signal.aborted || busy || !connector) return Promise.reject(new Error('Word command unavailable'))
                const currentConnector = connector
                busy = true
                const asc = win.Asc ??= { scope: {} }
                asc.scope = scope
                return new Promise<T>((resolve, reject) => {
                  const abort = () => { clearTimeout(timer); busy = false; reject(new Error('Word command cancelled')) }
                  const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); failed(); reject(new Error('Word command unconfirmed')) }, launch.requestTimeoutMs)
                  signal.addEventListener('abort', abort, { once: true })
                  try {
                    currentConnector.callCommand(operation, (result) => {
                      clearTimeout(timer); signal.removeEventListener('abort', abort); busy = false
                      if (valid && !signal.aborted) resolve(result)
                      else reject(new Error('Word command expired'))
                    })
                  } catch (error) { clearTimeout(timer); signal.removeEventListener('abort', abort); busy = false; reject(error instanceof Error ? error : new Error(String(error))) }
                })
              },
              download() { if (!editor) throw new Error('Editor closed'); editor.downloadAs('docx') },
            })
          } catch { failed() }
        },
        onError: failed,
        onDownloadAs(event: { data: { url: string; fileType: string } }) {
          if (!valid || signal.aborted || (launch.maxRangeCells !== undefined || launch.slideLimits !== undefined)) return
          try {
            const url = new URL(event.data.url)
            if (url.origin !== launch.editorOrigin || url.username || url.password || event.data.fileType !== 'docx') throw new Error('Unexpected export')
            onDownload(url.href)
          } catch { failed() }
        },
      } })
    } catch { failed() }
  }
  signal.addEventListener('abort', () => {
    clearTimeout(loading); clearTimeout(expiry); valid = false
    try { connector?.disconnect() } finally { editor?.destroyEditor(); script.remove() }
  }, { once: true })
  doc.head.appendChild(script)
}
