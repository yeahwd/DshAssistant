import { expect, it } from 'vitest'
import OfficeExperts from '../src/index.ts'
import { expertPreset } from '../src/preset.ts'
import { expertRecordSchema } from '../src/spec.ts'
import type { ExpertId, ExpertVersion } from '../src/types.ts'

const version: ExpertVersion = { version: 1, name: 'Review', instructions: '  Keep {{literal}}\n',
  skills: [], connectors: [], files: false, shell: false,
}

it('requires a positive deployment instruction limit and passes it into the reserved preset', () => {
  expect(OfficeExperts.Config['~standard'].validate({})).toHaveProperty('issues')
  expect(() => OfficeExperts.Config({ instructionMaxBytes: 0 })).toThrow()
  const config = OfficeExperts.Config({ instructionMaxBytes: 1234 })
  const preset = expertPreset('expert' as ExpertId, version, config.instructionMaxBytes)
  expect(preset.selectable).toBe(false)
  expect(preset.plugins).toContainEqual({ name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 1234 } })
  expect(preset.plugins).toContainEqual({ name: '@deepseek-ai/dsh-persona', config: { prefix: version.instructions, interpolate: false } })
})

it('rejects missing or noncontiguous persisted versions while retaining tombstones', () => {
  const record = { revision: 2, enabled: false, deleted: true, versions: [version] }
  expect(expertRecordSchema.parse(record)).toEqual(record)
  expect(expertRecordSchema.safeParse({ ...record, versions: [] }).success).toBe(false)
  expect(expertRecordSchema.safeParse({ ...record, versions: [version, { ...version, version: 3 }] }).success).toBe(false)
})
