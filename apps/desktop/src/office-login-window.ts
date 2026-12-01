/** The private sign-in window exists before any local workspace or Host is opened. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import type { DesktopLocale } from './locale.ts'
import { officeSignIn, type OfficeSession } from './office-login.ts'
import { welcomeWindowOptions } from './welcome-window.ts'

/** Present one password form bound to the provisioned origin.
 * @param locale Desktop language.
 * @param origin Administrator-selected workplace identity origin.
 * @param verificationLost Whether the previous workspace lost session verification.
 * @returns Verified session and the window to dismiss once the workspace opens, or undefined on close.
 */
export async function openOfficeLogin(
  locale: DesktopLocale, origin: string, verificationLost: boolean,
): Promise<{ account: OfficeSession; window: BrowserWindow } | undefined> {
  const options = welcomeWindowOptions(process.platform, locale)
  const flags = ['--dsh-office-login=' + origin, ...(verificationLost ? ['--dsh-office-verification-lost'] : [])]
  const window = new BrowserWindow({ ...options, webPreferences: { ...options.webPreferences,
    preload: fileURLToPath(new URL('./preload-office-login.cjs', import.meta.url)),
    partition: 'office-login', additionalArguments: [...options.webPreferences?.additionalArguments ?? [], ...flags] } })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  let finish!: (account: OfficeSession | undefined) => void
  const result = new Promise<OfficeSession | undefined>((resolve) => { finish = resolve })
  let busy = false
  const channel = 'dsh-office:sign-in'
  ipcMain.handle(channel, async (event, user: unknown, password: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || busy) return 'unavailable'
    if (typeof user !== 'string' || typeof password !== 'string' || !user || user.length > 64 || !password || password.length > 1024) return 'denied'
    busy = true
    const account = await officeSignIn(origin, user, password)
    if (typeof account === 'string') { busy = false; return account }
    if (window.isDestroyed()) { await account.logout().catch(() => undefined); return 'unavailable' }
    finish(account)
    return 'accepted'
  })
  window.once('closed', () => { ipcMain.removeHandler(channel); finish(undefined) })
  try {
    await window.loadFile(join(app.getAppPath(), 'renderer', 'welcome.html'))
    window.show()
    const account = await result
    return account && { account, window }
  } catch (error) { if (!window.isDestroyed()) window.destroy(); throw error }
}
