/** Only the private password form can invoke this window's sign-in action. */
import { contextBridge, ipcRenderer } from 'electron'
import { resolveDesktopLocale } from './locale.ts'
import type { OfficeLoginApi } from './welcome-api.ts'

const argument = (name: string) => process.argv.find(value => value.startsWith(name))?.slice(name.length)
const origin = argument('--dsh-office-login=')
const locale = argument('--dsh-welcome-locale=')
if (!origin || !locale) throw new Error('Office sign-in requires a workplace and language')
const api: OfficeLoginApi = {
  ...resolveDesktopLocale(locale, 'DSH Office'), origin,
  verificationLost: process.argv.includes('--dsh-office-verification-lost'),
  signIn: (user, password) => ipcRenderer.invoke('dsh-office:sign-in', user, password),
}
contextBridge.exposeInMainWorld('dshOfficeLogin', api)
