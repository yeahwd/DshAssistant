/** Validated identity integration settings and restart-safe operation receipts. */
import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Opaque configuration identifier shared by identity integration owners. */
export type IntegrationId = Branded<'WorkplaceIntegration'>
const id = z.uuidv4().transform(value => value as IntegrationId)
const text = z.string().trim().min(1).max(128)
/** HTTPS endpoints, with explicit loopback HTTP support for private development. */
export const integrationUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value)
    return (
      !!url &&
      !url.username &&
      !url.password &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
    )
  })
/** Supported field operations are bounded and do not execute administrator-supplied code. */
export const fieldMapping = z
  .object({
    target: z.enum(['userId', 'name', 'username', 'phone', 'email', 'employeeNumber', 'position', 'joinedOn']),
    path: z
      .string()
      .regex(/^[\w-]+(?:\.[\w-]+)*$/u)
      .max(256),
    transform: z.enum(['string', 'lower', 'upper', 'trim']).default('string'),
    prefix: z.string().max(64).default(''),
    suffix: z.string().max(64).default(''),
  })
  .strict()
const match = fieldMapping.pick({ path: true, transform: true, prefix: true, suffix: true }).extend({
  target: z.enum(['userId', 'username', 'email', 'phone']),
})
const common = {
  id,
  org: text,
  name: text,
  enabled: z.boolean(),
  revision: z.int().positive(),
  updated: z.iso.datetime(),
}
/** Source credentials are sealed before persistence and never included in console snapshots. */
export const directorySource = z
  .object({
    ...common,
    provider: z.enum([
      'bridge',
      'feishu',
      'dingtalk',
      'wecom',
      'wecom-private',
      'wecom-service',
      'entra',
      'ad',
      'ldap',
    ]),
    endpoint: z.string().max(2048),
    clientId: z.string().max(512),
    secret: z.string(),
    tenantId: z.string().max(256).default(''),
    tokenEndpoint: z.string().max(2048).default(''),
    baseDN: z.string().max(1024).default(''),
    filter: z.string().max(1024).default('(objectClass=person)'),
    departmentFilter: z.string().max(1024).default('(objectClass=organizationalUnit)'),
    mapping: z.array(fieldMapping).min(2).max(8),
    rootDepartment: z.uuidv4(),
    deletionLimit: z.int().nonnegative().max(100000),
    departmentDeletionLimit: z.int().nonnegative().max(100000),
    fullIntervalMinutes: z.int().min(0).max(525600),
    incrementalIntervalMinutes: z.int().min(0).max(525600),
    nextFull: z.iso.datetime().optional(),
    nextIncremental: z.iso.datetime().optional(),
    firstFull: z.boolean(),
    cursor: z.string().max(8192).optional(),
    actor: text,
    actorGeneration: z.int().nonnegative(),
    bindings: z.array(
      z.object({
        external: z.string().min(1).max(2048),
        local: text,
        fingerprint: z.string(),
        kind: z.enum(['member', 'department']),
      }),
    ),
  })
  .strict()
/** Authentication configuration is independent from directory synchronization. */
export const authenticationSource = z
  .object({
    ...common,
    provider: z.enum(['oidc', 'oauth2', 'jwt', 'cas', 'saml', 'ldap', 'ad', 'feishu', 'dingtalk', 'wecom', 'entra']),
    description: z.string().max(512),
    tenantId: z.string().max(256).default(''),
    clientId: z.string().max(512),
    secret: z.string(),
    issuer: z.string().max(2048),
    authorizationEndpoint: z.string().max(2048),
    tokenEndpoint: z.string().max(2048),
    userinfoEndpoint: z.string().max(2048),
    jwksUri: z.string().max(2048),
    publicKey: z.string().max(32768),
    scope: z.string().max(512),
    tokenAuth: z.enum(['basic', 'post', 'none']),
    clockSkewSeconds: z.int().min(0).max(120),
    maxAgeSeconds: z.int().min(1).max(3600),
    baseDN: z.string().max(1024),
    filter: z.string().max(1024),
    rules: z.array(z.array(match).min(1).max(4)).min(1).max(8),
    unmatched: z.enum(['reject', 'create']),
    department: z.union([z.uuidv4(), z.literal('')]),
    mapping: z.array(fieldMapping).min(2).max(8),
    bindings: z.array(
      z.object({
        subject: z.string().min(1).max(2048),
        user: text,
        generation: z.int().nonnegative(),
      }),
    ),
    actor: text,
    actorGeneration: z.int().nonnegative(),
  })
  .strict()
/** Workbench entries start a configured authentication source and retain a local landing page. */
export const workbenchEntry = z
  .object({
    ...common,
    provider: z.enum(['feishu', 'dingtalk', 'jwt']),
    description: z.string().max(512),
    source: id,
    landing: z.enum(['assistants', 'knowledge', 'account']),
  })
  .strict()
/** Application directory rights and employee visibility are intentionally separate. */
export const openApplication = z
  .object({
    ...common,
    description: z.string().max(512),
    secret: z.string(),
    redirects: z.array(integrationUrl).max(20),
    logoutRedirects: z.array(integrationUrl).max(20),
    backchannelLogout: z.union([integrationUrl, z.literal('')]),
    grants: z.array(z.enum(['client_credentials', 'authorization_code', 'refresh_token'])).min(1),
    scopes: z.array(z.enum(['openid', 'profile', 'email', 'phone', 'directory.read', 'directory.write'])).min(1),
    accessTtl: z.int().min(60).max(86400),
    refreshTtl: z.int().min(300).max(2592000),
    idTtl: z.int().min(60).max(86400),
    directoryScope: z
      .object({
        all: z.boolean(),
        departments: z.array(z.uuidv4()),
        users: z.array(text),
      })
      .strict(),
    visibleTo: z
      .object({
        all: z.boolean(),
        departments: z.array(z.uuidv4()),
        users: z.array(text),
      })
      .strict(),
    created: z.iso.datetime(),
    actor: text,
    actorGeneration: z.int().nonnegative(),
  })
  .strict()
const row = z.object({
  kind: z.enum(['member', 'department']),
  external: z.string().min(1).max(2048),
  action: z.enum(['create', 'update', 'delete', 'retain']),
  status: z.enum(['pending', 'success', 'conflict', 'failed']),
  local: z.string(),
  reason: z.string().max(256),
})
/** Sync receipts distinguish rejected plans, partial commits and interrupted operations. */
export const synchronizationReceipt = z.object({
  id,
  source: id,
  org: text,
  mode: z.enum(['full', 'incremental']),
  trigger: z.enum(['manual', 'scheduled']),
  status: z.enum(['running', 'success', 'partial', 'failed', 'protected', 'interrupted', 'skipped']),
  started: z.iso.datetime(),
  finished: z.iso.datetime().optional(),
  actor: text,
  revision: z.int().positive(),
  rows: z.array(row),
  reason: z.string(),
})
/** Installation-wide integration ledger; account and department writes retain their existing owners. */
export const integrationState = z.object({
  revision: z.int().nonnegative(),
  sources: z.array(directorySource),
  auth: z.array(authenticationSource),
  workbenches: z.array(workbenchEntry),
  apps: z.array(openApplication),
  runs: z.array(synchronizationReceipt),
  groups: z.array(
    z.object({
      id,
      org: text,
      name: text,
      description: z.string().max(512),
      users: z.array(text),
      revision: z.int().positive(),
    }),
  ),
  oauth: z.array(
    z.object({
      model: text,
      id: z.string(),
      payload: z.record(z.string(), z.unknown()),
      expires: z.number(),
    }),
  ),
  replay: z.array(z.object({ key: z.string(), expires: z.number() })),
  history: z.array(
    z.object({
      id,
      org: text,
      actor: text,
      action: text,
      target: z.string(),
      at: z.iso.datetime(),
    }),
  ),
  signing: z.string(),
  cookies: z.string(),
})
/** Dedicated durable data, encrypted credentials and protocol receipts for identity integrations. */
export const integrationDomain = defineDomain({
  name: 'workplace_integrations',
  version: 1,
  tables: {},
  global: {
    schema: integrationState,
    initial: {
      revision: 0,
      sources: [],
      auth: [],
      workbenches: [],
      apps: [],
      groups: [],
      runs: [],
      oauth: [],
      replay: [],
      history: [],
      signing: '',
      cookies: '',
    },
  },
})
/** Validated source configuration. */
export type DirectorySource = z.infer<typeof directorySource>
/** Validated identity provider configuration. */
export type AuthenticationSource = z.infer<typeof authenticationSource>
/** Validated application configuration. */
export type OpenApplication = z.infer<typeof openApplication>
/** Durable identity integration state. */
export type IntegrationState = z.infer<typeof integrationState>
/** Durable synchronization result. */
export type SynchronizationReceipt = z.infer<typeof synchronizationReceipt>
