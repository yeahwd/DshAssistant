/** Translate saved expert choices into ordinary scoped Cordis plugin rows. */
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import type { ExpertId, ExpertVersion } from './types.ts'

/** Address one immutable version in the existing Session header.
 * @param id Expert identity.
 * @param version Saved version number.
 * @returns Stable preset identifier.
 */
export function expertPresetId(id: ExpertId, version: number): string { return `office-expert:${id}:${version}` }

/** Compose explicitly selected local capabilities; connectors are admitted separately by their owner.
 * @param id Expert identity.
 * @param version Saved expert instructions and capability choices.
 * @param instructionMaxBytes Deployment instruction byte limit.
 * @returns A retained preset reserved for expert launches and historical recovery.
 */
export function expertPreset(id: ExpertId, version: ExpertVersion, instructionMaxBytes: number): PresetDefinition {
  const plugins: PresetDefinition['plugins'][number][] = [
    { name: '@deepseek-ai/dsh-persona', config: { prefix: version.instructions, interpolate: false } },
    { name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: instructionMaxBytes } },
    { name: '@deepseek-ai/dsh-time-context' },
    { name: '@deepseek-ai/dsh-tool-ask-user' },
    { name: '@deepseek-ai/dsh-tool-present' },
  ]
  if (version.files) plugins.push(
    { name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: false } },
    { name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
  )
  if (version.shell) plugins.push({ name: process.platform === 'win32' ? '@deepseek-ai/dsh-tool-pwsh' : '@deepseek-ai/dsh-tool-bash' })
  if (version.skills.length > 0) plugins.push({ name: '@deepseek-ai/dsh-tool-skill' })
  return { id: expertPresetId(id, version.version), name: `${version.name} · v${version.version}`, selectable: false, plugins }
}
