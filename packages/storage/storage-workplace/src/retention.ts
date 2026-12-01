/** Remove derived workplace content before resource listeners open, including disabled features' stored rows. */
import type { Context } from '@deepseek-ai/cordis'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { teamDomain } from './collaboration/library.ts'
import { publicationDomain } from './publication/releases.ts'
import { catalogDomain } from './catalog/releases.ts'

/** Remove the collaborative revisions and document grants for an expired object.
 * @param team Exclusively held domain or serialized live owner.
 * @param org Organization of the source object.
 * @param id Expired object identifier.
 */
export async function purgeLibrary(team: Domain<typeof teamDomain>, org: string, id: string): Promise<void> {
  const docs = team.table('documents'), grants = team.table('grants')
  for (const [key, row] of docs.entries()) if (row.org === org && row.id === id) await docs.delete(key)
  for (const [key, row] of grants.entries()) if (row.org === org && row.scope === id) await grants.delete(key)
}

/** Remove the site versions and public pointers for an expired object.
 * @param sites Exclusively held domain or serialized live owner.
 * @param org Organization of the source object.
 * @param id Expired object identifier.
 */
export async function purgeSites(sites: Domain<typeof publicationDomain>, org: string, id: string): Promise<void> {
  const table = sites.table('sites')
  for (const [key, row] of table.entries()) {
    if (row.org !== org || !row.versions.some(v => v.object === id)) continue
    const versions = row.versions.filter(v => v.object !== id)
    await table.put(key, { ...row, versions, title: versions.length ? row.title : '',
      live: row.live?.object === id ? null : row.live, revision: row.revision + 1 })
  }
}

/** Remove the distributed catalog listing while reserving its version for an expired object.
 * @param catalog Exclusively held domain or serialized live owner.
 * @param org Organization of the source object.
 * @param id Expired object identifier.
 */
export async function purgeCatalog(catalog: Domain<typeof catalogDomain>, org: string, id: string): Promise<void> {
  const table = catalog.table('releases')
  for (const [key, row] of table.entries()) {
    if (row.org !== org || row.state === 'retired' || row.object !== id) continue
    await table.put(key, { state: 'retired', org, owner: row.owner, category: row.category,
      manifest: { name: row.manifest.name, version: row.manifest.version } })
  }
}

type Purge = (org: string, id: string) => Promise<void>

/** Reconcile an expiry against active services and the databases of disabled features.
 * @param ctx Host storage facility.
 * @param org Organization recorded in the object journal.
 * @param id Qualified source object.
 * @param live Serial writers of the enabled features.
 */
export async function purgeObjectReferences(ctx: Context, org: string, id: string,
  live: { team?: Purge | undefined; sites?: Purge | undefined; catalog?: Purge | undefined } = {}): Promise<void> {
  if (live.team) await live.team(org, id)
  else {
    const db = await ctx.storageDomain.open(teamDomain)
    try { await purgeLibrary(db, org, id) } finally { await db.close() }
  }
  if (live.sites) await live.sites(org, id)
  else {
    const db = await ctx.storageDomain.open(publicationDomain)
    try { await purgeSites(db, org, id) } finally { await db.close() }
  }
  if (live.catalog) await live.catalog(org, id)
  else {
    const db = await ctx.storageDomain.open(catalogDomain)
    try { await purgeCatalog(db, org, id) } finally { await db.close() }
  }
}
