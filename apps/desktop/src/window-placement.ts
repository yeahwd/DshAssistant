/** Restore Office's main window only on an available display. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Rectangle } from 'electron'

const rectangle = z.object({
  x: z.number().int(), y: z.number().int(), width: z.number().int().min(520), height: z.number().int().min(600),
})

/**
 * @param directory - Electron's product-specific user data directory.
 * @param displays - Current display work areas in logical pixels.
 * @returns Last visible window bounds, clipped to its display. A removed display uses Electron's default placement.
 */
export function readWindowPlacement(directory: string, displays: readonly Rectangle[]): Rectangle | undefined {
  try {
    const saved = rectangle.parse(JSON.parse(readFileSync(join(directory, 'desktop', 'window.json'), 'utf8')))
    const display = displays.find(area => saved.x >= area.x && saved.y >= area.y &&
      saved.x < area.x + area.width && saved.y < area.y + area.height)
    if (!display) return undefined
    const width = Math.min(saved.width, display.width)
    const height = Math.min(saved.height, display.height)
    return { width, height, x: Math.min(saved.x, display.x + display.width - width),
      y: Math.min(saved.y, display.y + display.height - height) }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) console.warn('desktop: saved window position unavailable')
    return undefined
  }
}

/**
 * @param directory - Electron's product-specific user data directory.
 * @param bounds - Primary window's normal bounds before closing.
 */
export function saveWindowPlacement(directory: string, bounds: Rectangle): void {
  const parent = join(directory, 'desktop')
  const path = join(parent, 'window.json')
  try {
    mkdirSync(parent, { recursive: true, mode: 0o700 })
    writeFileSync(path + '.tmp', JSON.stringify(bounds), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  } catch (error) { console.warn('desktop: window position could not be saved', error) }
}
