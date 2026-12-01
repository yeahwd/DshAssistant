/** Package terminal launch scripts that reuse the installed Electron runtime. */

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { desktopProduct } from './desktop-product.mjs'
import { join } from 'node:path'

/**
 * Copy the platform launcher into the application's public command directory.
 * @param destination - Physical runtime/cli directory prepared for the application.
 * @param platform - Target Desktop operating system.
 */
export function prepareDesktopCli(destination: string, platform: 'darwin' | 'win32'): void {
  const name = platform === 'win32' ? 'dsh.cmd' : 'dsh'
  const command = join(destination, 'bin', name)
  mkdirSync(join(destination, 'bin'), { recursive: true })
  const product = desktopProduct(process.env)
  let script = readFileSync(join(import.meta.dirname, '..', 'cli', name), 'utf8')
  if (product.office) {
    script = script.replaceAll('DeepSeek Harness', product.name)
    script = platform === 'win32'
      ? script.replace('set "ELECTRON_RUN_AS_NODE=1"', [
        'if not defined DSH_OFFICE_HOME set "DSH_OFFICE_HOME=%USERPROFILE%\\.dsh-office"',
        'set "DSH_HOME=%DSH_OFFICE_HOME%"', 'set "DSH_AGENTS_HOME=%DSH_OFFICE_HOME%\\agents"',
        'set "DSH_WORKSPACE_DOCUMENTS_DIRECTORY=%DSH_OFFICE_HOME%\\workspaces"', 'set "ELECTRON_RUN_AS_NODE=1"',
      ].join('\r\n'))
      : script.replace('ELECTRON_RUN_AS_NODE=1 exec', [
        'export DSH_HOME="${DSH_OFFICE_HOME:-$HOME/.dsh-office}"', 'export DSH_AGENTS_HOME="$DSH_HOME/agents"',
        'export DSH_WORKSPACE_DOCUMENTS_DIRECTORY="$DSH_HOME/workspaces"', 'ELECTRON_RUN_AS_NODE=1 exec',
      ].join('\n'))
  }
  writeFileSync(command, script)
  if (platform === 'darwin') chmodSync(command, 0o755)
}
