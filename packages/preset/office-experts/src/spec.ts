/** Validated durable storage for immutable expert revisions and deletion tombstones. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { ExpertId, ExpertRecord } from './types.ts'

/** Expert records keep every version so persisted preset identities remain resolvable. */
export const expertRecordSchema = z.object({
  revision: z.number().int().positive(),
  enabled: z.boolean(),
  deleted: z.boolean(),
  versions: z.array(z.object({
    version: z.number().int().positive(),
    name: z.string().refine(value => value.trim().length > 0, 'Text must not be blank'),
    instructions: z.string().refine(value => value.trim().length > 0, 'Text must not be blank'),
    skills: z.array(z.string().min(1)),
    connectors: z.array(z.string().min(1)),
    files: z.boolean(),
    shell: z.boolean(),
  })).min(1),
}).refine(record => record.versions.every((version, index) => version.version === index + 1), 'Expert versions must be contiguous')

/** One atomic record owns current metadata and all historical versions. */
export const officeExpertsDomain = defineDomain({
  name: 'office_experts', version: 1,
  tables: { experts: domainTable<ExpertId, ExpertRecord>(expertRecordSchema) },
})
