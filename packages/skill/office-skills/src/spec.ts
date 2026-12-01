/** Validated metadata for managed instruction bundle versions. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { OfficeSkillId, OfficeSkillRecord } from './types.ts'

/** Dependencies are explicit executable names and bundle package identities. */
export const requirementsSchema = z.object({
  commands: z.array(z.string().min(1).regex(/^[^/\\\s]+$/u)).default([]),
  bundles: z.array(z.string().min(1)).default([]),
}).strict()
const definitionSchema = z.object({
  name: z.string().min(1), description: z.string().min(1), content: z.string(),
  invocation: z.object({ modelInvocable: z.boolean(), userInvocable: z.boolean() }),
  source: z.string(), provider: z.string(), path: z.string().optional(), whenToUse: z.string().optional(),
  resourceBase: z.object({ kind: z.literal('directory'), path: z.string() }).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).transform(({ path, whenToUse, resourceBase, metadata, ...required }) => ({
  ...required, ...(path === undefined ? {} : { path }), ...(whenToUse === undefined ? {} : { whenToUse }),
  ...(resourceBase === undefined ? {} : { resourceBase }), ...(metadata === undefined ? {} : { metadata }),
}))
/** One atomic write selects the current version without changing retained versions. */
export const officeSkillsDomain = defineDomain({
  name: 'office_skills', version: 1,
  tables: { skills: domainTable<OfficeSkillId, OfficeSkillRecord>(z.object({
    revision: z.number().int().positive(), enabled: z.boolean(), deleted: z.boolean(),
    versions: z.array(z.object({ version: z.number().int().positive(), directory: z.uuid(),
      definition: definitionSchema, requirements: requirementsSchema })).min(1),
  }).refine(record => record.versions.every((version, index) => version.version === index + 1), 'Skill versions must be contiguous')) },
})
