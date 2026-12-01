/** Department authority, queued decisions and plugin page ownership. */
import { randomUUID } from 'node:crypto'
import { it, expect, vi, onTestFinished } from 'vitest'
import { Directory, accountsSchema, workplaceDomain } from '../src/access.ts'
import { EnterpriseOffice } from '../src/enterprise.ts'
import { WorkplaceConsolePages, destinations } from '../src/console-pages.ts'

it('expires the department delegation between review and submission and retains the original administrator', async () => {
  let state = structuredClone(workplaceDomain.global.initial)
  const directory = new Directory(
    {
      global: {
        get: () => state,
        set: async (next) => {
          state = structuredClone(next)
        },
      },
    },
    { authenticate: async () => undefined },
    60000,
    4,
    true,
  )
  onTestFinished(() => directory.stop())
  await directory.bootstrap(
    accountsSchema.parse(
      ['boss', 'delegate', 'employee'].map(user => ({ user, org: 'hq', role: user === 'boss' ? 'admin' : 'member' })),
    ),
  )
  const boss = directory.openSession('boss'),
    delegate = directory.openSession('delegate'),
    parent = randomUUID(),
    child = randomUUID()
  const office = new EnterpriseOffice(directory, {
    hierarchy: () => ({
      revision: 1,
      departments: [
        { id: parent, name: 'Finance' },
        { id: child, name: 'Payments', parentId: parent },
      ],
    }),
    departmentOf: (_org, user) => (user === 'employee' ? child : parent),
  })
  const time = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(time)
  onTestFinished(() => { vi.restoreAllMocks() })
  const form = new URLSearchParams({
    operation: 'delegate',
    department: parent,
    target: 'delegate',
    duty: 'entitle',
    descendants: 'on',
    expires: new Date(time + 500).toISOString(),
    reason: 'Coverage',
  })
  form.set('review', office.preview(boss, 'hq', form).review)
  await office.apply(boss, 'hq', form)
  const seat = new URLSearchParams({
    operation: 'eligibility',
    target: 'employee',
    decision: 'revoke',
    reason: 'Reassignment',
  })
  seat.set('review', office.preview(delegate, 'hq', seat).review)
  vi.mocked(Date.now).mockReturnValue(time + 500)
  expect(office.allows(delegate, 'hq', 'inspect')).toBe(false)
  await expect(office.apply(delegate, 'hq', seat)).rejects.toMatchObject({ status: 403 })
  expect(directory.entitled('employee')).toBe(true)
  expect(directory.managesCompany(boss, 'hq')).toBe(true)
  expect(directory.enterprise().changes).toHaveLength(1)
})

it('checks page availability and permission and disposes only the registered contribution', () => {
  const pages = new WorkplaceConsolePages()
  let active = true
  const page = {
    id: 'private-status',
    title: { en: 'Status', zh: '状态' },
    permission: 'operate' as const,
    available: () => active,
    read: () => [],
  }
  const remove = pages.register(page)
  expect(() => pages.register(page)).toThrow()
  expect(pages.visible(p => p === 'member')).toEqual([])
  expect(pages.visible(p => p === 'operate')).toEqual([page])
  active = false
  expect(pages.visible(() => true)).toEqual([])
  remove()
  active = true
  expect(pages.visible(() => true)).toEqual([])
  expect(destinations).toMatchInlineSnapshot(`
    {
      "access": "inspect",
      "account": "member",
      "assistants": "member",
      "audit": "audit",
      "controls": "company",
      "delivery": "member",
      "knowledge": "member",
      "members": "member",
      "operations": "operate",
      "overview": "company",
      "policy": "company",
      "usage": "audit",
    }
  `)
})

it('keeps company diagnostic counts separate from audit records and removes only the contributing plugin', () => {
  const pages = new WorkplaceConsolePages()
  const read = (org: string) => ({ records:1, events:[{ id:org,action:'publish',at:'2026-01-01T00:00:00Z' }] })
  const remove = pages.registerEvidence('library',read)
  expect(() => pages.registerEvidence('library',read)).toThrow()
  expect(pages.diagnostics('north')).toEqual([{ provider:'library',records:1 }])
  expect(pages.diagnostics('south',true)[0]?.events?.[0]?.id).toBe('south')
  remove()
  expect(pages.diagnostics('north')).toEqual([])
  pages.registerEvidence('library',()=>({ records:0 }))
  remove()
  expect(pages.diagnostics('north')).toEqual([{ provider:'library',records:0 }])
})
