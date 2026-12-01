/** Installation-owned optional providers for the explicitly enabled office device tools. */
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'

/** Read the same launch switches for profile boot and configuration dumps.
 * @returns Device provider entries that mount only while the office service is present.
 */
export function officeDeviceOverlay(): PatchOptions[] {
  const entries: NonNullable<PatchOptions['insert']> = []
  if (process.env.DSH_OFFICE_BROWSER === '1') {
    entries.push({ id: 'office-browser', name: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
      inject: ['officeDeviceControl'], config: { mode: 'launch', headless: true, executablePath: process.env.DSH_OFFICE_CHROMIUM || undefined } })
  }
  if (process.platform === 'darwin' && process.env.DSH_OFFICE_DESKTOP === '1') {
    entries.push({ id: 'office-macos-desktop', name: '@deepseek-ai/dsh-experimental-cua-macos',
      inject: ['officeDeviceControl'], config: { agentPreset: 'office' } },
    { id: 'office-desktop-settings', name: '@deepseek-ai/dsh-cua', inject: ['officeDeviceControl'] })
  }
  return entries.length ? [{ insert: entries }] : []
}
