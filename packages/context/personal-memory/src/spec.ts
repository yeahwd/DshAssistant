/** Atomic memory documents; deletion removes text from the current domain. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { MemoryCollection, MemoryId } from './types.ts'

/** Scope document validated on disk and on writes, without obsolete revisions. */
export const memoryCollectionSchema = z.object({
  revision: z.number().int().nonnegative(),
  enabled: z.boolean(),
  extractionEnabled: z.boolean().optional(),
  entries: z.array(z.object({
    id: z.uuid().transform(value => value as MemoryId),
    revision: z.number().int().positive(),
    pending: z.boolean().optional(),
    topic: z.string().min(1), text: z.string().min(1), enabled: z.boolean(),
  }).refine(entry => entry.pending !== true || !entry.enabled, 'Pending candidates cannot be enabled')),
}).refine(value => new Set(value.entries.map(entry => entry.id)).size === value.entries.length
  && new Set(value.entries.map(entry => entry.topic)).size === value.entries.length, 'Memory identities and topics must be unique')

/** New domain version; no existing Session or storage generation is rewritten. */
export const personalMemoryDomain = defineDomain({
  name: 'personal_memory', version: 1,
  tables: { scopes: domainTable<string, MemoryCollection>(memoryCollectionSchema) },
})
