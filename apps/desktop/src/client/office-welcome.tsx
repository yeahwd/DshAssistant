/** Mount the local React renderer before Electron reveals the welcome window. */
import '@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { OfficeLogin } from './OfficeLogin.tsx'
import type { OfficeLoginApi } from '../welcome-api.ts'

declare global { interface Window { dshOfficeLogin: OfficeLoginApi } }

const container = document.getElementById('root')
if (container === null) throw new Error('desktop welcome: missing React root')
const root = createRoot(container)
const api = window.dshOfficeLogin
document.documentElement.lang = api.id
document.title = api.messages.officeLogin
flushSync(() => { root.render(<OfficeLogin api={api} />) })
window.addEventListener('pagehide', () => { root.unmount() }, { once: true })
