/** Immutable company resource versions and independently revocable distribution policies. */
import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Stable resource identity, independent of its revision or selected publication. */
export type ResourceId = Branded<'WorkplaceResource'>
/** Resource families with distinct configuration editors. */
export const resourceKind = z.enum(['skills', 'suites', 'experts', 'instructions', 'playbooks', 'agents', 'connectors'])
/** Membership generations prevent grants from surviving departure and re-enrollment. */
export const resourceAudience = z.object({
  all: z.boolean(), departments: z.array(z.string()),
  users: z.array(z.object({ user: z.string(), generation: z.int().nonnegative() })),
}).strict()
/** A fixed dependency version must remain published and authorized at invocation. */
export const resourceReference = z.object({ id: z.string(), version: z.int().positive() }).strict()
/** Typed configuration kept with each immutable version. */
export const resourceContent = z.object({
  name: z.string().trim().min(1).max(80), description: z.string().max(500),
  instructions: z.string().max(65536), model: z.string().max(96),
  welcome: z.string().max(500), prompts: z.array(z.string().max(500)).max(8),
  expertType: z.enum(['single', 'team']),
  steps: z.array(z.object({ title: z.string().min(1).max(80), instruction: z.string().min(1).max(4000) })).max(40),
  dependencies: z.array(resourceReference).max(100),
  context: z.object({ currentFile: z.boolean(), knowledge: z.boolean() }).strict(),
  connector: z.object({ binding: z.string().max(120), action: z.string().max(120) }).strict(),
  files: z.array(z.object({ path: z.string().max(512), text: z.string() }).strict()).max(500),
  packageName: z.string().max(120), packageVersion: z.string().max(80),
}).strict()
/** Scanner findings describe indicators, not an execution approval or security certification. */
export const resourceFinding = z.object({ path: z.string(), line: z.int().positive(), kind: z.enum(['executable', 'network', 'instruction', 'secret']) })
const version = z.object({
  number: z.int().positive(), at: z.iso.datetime(), actor: z.string(), content: resourceContent,
  findings: z.array(resourceFinding), review: z.object({ actor: z.string(), at: z.iso.datetime(), reason: z.string() }).optional(),
})
const entry = z.object({
  id: z.string(), org: z.string(), kind: resourceKind, revision: z.int().positive(),
  enabled: z.boolean(), deleted: z.boolean(), category: z.string(), order: z.int().nonnegative(),
  featured: z.boolean(), audience: resourceAudience, published: z.int().positive().nullable(),
  versions: z.array(version).min(1), legacy: z.string().optional(),
})
const policy = z.object({
  id: z.string(), org: z.string(), kind: resourceKind, name: z.string().min(1).max(80),
  mode: z.enum(['limit', 'deny', 'default', 'mandatory', 'mandatory-removable']),
  audience: resourceAudience, resources: z.array(z.string()),
})
/** Independent resource storage; existing tenant publications are retained until explicitly imported. */
export const resourceState = z.object({
  revision: z.int().nonnegative(), resources: z.array(entry), policies: z.array(policy),
  categories: z.array(z.object({
    id: z.string(), org: z.string(), kind: resourceKind, name: z.string().min(1).max(80), audience: resourceAudience,
  })),
  installations: z.array(z.object({
    org: z.string(), user: z.string(), generation: z.int().nonnegative(),
    resource: z.string(), version: z.int().positive(), installed: z.boolean(),
  })),
  history: z.array(z.object({
    id: z.string(), org: z.string(), actor: z.string(), action: z.string(), target: z.string(), at: z.iso.datetime(),
  })),
})
/** Durable resource ledger, separate from released Session and account formats. */
export const resourceDomain = defineDomain({
  name: 'workplace_resources',
  version: 1,
  tables: {},
  global: {
    schema: resourceState,
    initial: resourceState.parse({ revision: 0, resources: [], policies: [], categories: [], installations: [], history: [] }),
  },
})
/** Validated resource ledger. */
export type ResourceState = z.infer<typeof resourceState>
/** One resource with retained versions. */
export type CompanyResource = ResourceState['resources'][number]
/** Validated resource audience. */
export type ResourceAudience = z.infer<typeof resourceAudience>
/** Saved configuration for a single immutable resource version. */
export type ResourceContent = z.infer<typeof resourceContent>
/** Create editor defaults for a new resource version.
 * @returns Editable fields ready for family-specific publication checks.
 */
export function emptyResourceContent(): ResourceContent {
  return { name: '', description: '', instructions: '', model: '', welcome: '', prompts: [], expertType: 'single', steps: [], dependencies: [], context: { currentFile: false, knowledge: false }, connector: { binding: '', action: '' }, files: [], packageName: '', packageVersion: '' }
}
