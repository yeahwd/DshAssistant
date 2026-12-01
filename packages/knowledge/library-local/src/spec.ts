/** Durable registrations contain identities and labels, never cached excerpts. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { LibrarySource, LibrarySourceId } from '@deepseek-ai/dsh-library/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Source identity validation used on reads and writes. */
export const librarySourceSchema = z.object({
  id: z.uuid().transform(value => value as LibrarySourceId),
  workspaceId: z.string().min(1).transform(value => value as WorkspaceId),
  path: z.string().min(1), category: z.string(),
})

/** Rebuildable index; only original-source registrations are durable. */
export const libraryDomain = defineDomain({
  name: 'local_library', version: 1,
  tables: { sources: domainTable<LibrarySourceId, LibrarySource>(librarySourceSchema) },
})
