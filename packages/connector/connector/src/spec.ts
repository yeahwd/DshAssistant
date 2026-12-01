/** Durable connection intent and external-write receipts. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { ConnectorId, ConnectorAccountId, ConnectorOperationId, ConnectorRecord, ConnectorOperation } from './types.ts'

/** Pending receipts remain uncertain after restart until the provider checks the external state. */
export const connectorsDomain = defineDomain({
  name: 'connectors', version: 1,
  tables: {
    connections: domainTable<ConnectorId, ConnectorRecord>(z.object({
      enabled: z.boolean(), revoked: z.boolean(), revocationPending: z.boolean(), authRequired: z.boolean(),
    })),
    operations: domainTable<ConnectorOperationId, ConnectorOperation>(z.object({
      id: z.string().transform(value => value as ConnectorOperationId),
      connector: z.string().transform(value => value as ConnectorId),
      target: z.record(z.string(), z.string()).optional(),
      operation: z.string(), accountId: z.string().transform(value => value as ConnectorAccountId),
      status: z.enum(['pending', 'succeeded', 'unknown', 'absent']), startedAt: z.number(),
    })),
  },
})
