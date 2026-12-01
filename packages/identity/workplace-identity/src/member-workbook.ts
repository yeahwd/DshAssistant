/** Bounded Excel member import, update and round-trip export. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import ExcelJS from 'exceljs'
import { Unzip, UnzipInflate } from 'fflate'
import { z } from 'zod'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { EnterpriseOffice, MemberCreationError } from './enterprise.ts'
import { CompanyRoles } from './roles.ts'

/** Stable workbook headers; userId identifies existing members and password cells are never exported. */
export const memberWorkbookColumns = ['userId', 'name', 'department', 'otherDepartments', 'username', 'phone', 'email', 'employeeNumber', 'position', 'joinedOn', 'password'] as const
/** One workbook row's independent result, safe to display and download. */
export interface WorkbookResult { line: number; user: string; label?: string; ok: boolean; reason: string }
const request = z.object({ file: z.string(), requestId: z.uuidv4(), lines: z.array(z.int().min(2)).optional() })

function rowId(batch: string, line: number): string {
  const hex = createHash('sha256').update(batch + ':' + String(line)).digest('hex').slice(0, 32)
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20)].join('-')
}
/** Workbook operations reuse per-member transactions and durable idempotency receipts. */
export class MemberWorkbooks {
  constructor(private readonly directory: Directory, private readonly group: GroupOffice, private readonly maxBytes: number) {}

  private async read(file: string): Promise<ExcelJS.Workbook> {
    if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(file)) throw new AccessError(400)
    const bytes = Buffer.from(file, 'base64')
    if (!bytes.length || bytes.length > this.maxBytes) throw new AccessError(400)
    let expanded = 0
    try {
      const archive = new Unzip((entry) => {
        entry.ondata = (error, chunk) => {
          if (error) throw error
          expanded += chunk.length
          if (expanded > this.maxBytes) throw new AccessError(400)
        }
        entry.start()
      })
      archive.register(UnzipInflate)
      // Incremental inflation bounds allocations even when ZIP size fields are forged.
      for (let offset = 0; offset < bytes.length; offset += 1024) {
        archive.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length)
      }
      const book = new ExcelJS.Workbook()
      await book.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
      if (!book.getWorksheet('Members')) throw new AccessError(400)
      return book
    } catch (error) {
      if (error instanceof AccessError) throw error
      throw new AccessError(400)
    }
  }

  /** Export a template, selected members, or a password-redacted failure workbook.
   * @param token Live administrator.
   * @param org Company.
   * @param input Export kind and selection or failed workbook rows.
   * @returns Base64 encoded XLSX bytes.
   */
  async export(token: string, org: string, input: unknown): Promise<{ file: string }> {
    const parsed = z.object({ kind: z.enum(['template', 'members', 'failures']), users: z.array(z.string()).optional(), file: z.string().optional(), lines: z.array(z.int().min(2)).optional() }).safeParse(input)
    if (!parsed.success) throw new AccessError(400)
    const cmd = parsed.data, roles = new CompanyRoles(this.directory, this.group)
    if (!roles.allows(token, org, cmd.kind === 'members' ? 'members.export' : 'members.write')) throw new AccessError(403)
    const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Members')
    sheet.addRow([...memberWorkbookColumns]); sheet.getRow(1).font = { bold: true }
    sheet.columns.forEach((col) => { col.width = 24 })
    if (cmd.kind === 'members') {
      const ledger = this.directory.enterprise()
      for (const member of this.directory.subjects().filter(m => m.org === org && m.status === 'active' && (!cmd.users || cmd.users.includes(m.user)))) {
        if (!roles.allows(token, org, 'members.export', { user: member.user })) continue
        const p = ledger.people.find(p => p.user === member.user)
        const value: Record<string, string> = { ...p?.details, userId: p?.details?.userId ?? member.user, name: p?.name ?? member.user, department: this.group.departmentOf(org, member.user) ?? '', otherDepartments: this.group.departmentsOf(org, member.user).filter(id => id !== this.group.departmentOf(org, member.user)).join(','), password: '' }
        sheet.addRow(memberWorkbookColumns.map(key => value[key] ?? ''))
      }
    } else if (cmd.kind === 'failures') {
      if (!cmd.file || !cmd.lines) throw new AccessError(400)
      const source = (await this.read(cmd.file)).getWorksheet('Members')
      assert(source)
      for (const line of cmd.lines) {
        if (line > source.rowCount) throw new AccessError(400)
        sheet.addRow(memberWorkbookColumns.map((key, i) => key === 'password' ? '' : source.getRow(line).getCell(i + 1).text))
      }
    }
    if (cmd.kind === 'template') { const deps = book.addWorksheet('Departments'); deps.addRow(['department', 'name', 'parent']); for (const d of this.group.hierarchy(org).departments) deps.addRow([d.id, d.name, d.parentId ?? '']) }
    return { file: Buffer.from(await book.xlsx.writeBuffer()).toString('base64') }
  }

  /** Apply selected workbook rows independently and retain failures for correction or retry.
   * @param token Live administrator.
   * @param org Company.
   * @param input XLSX bytes, batch identifier and optional retry row numbers.
   * @returns Row outcomes without passwords or internal exception text.
   */
  async import(token: string, org: string, input: unknown): Promise<{ rows: WorkbookResult[] }> {
    if (!new CompanyRoles(this.directory, this.group).allows(token, org, 'members.write')) throw new AccessError(403)
    const parsed = request.safeParse(input); if (!parsed.success) throw new AccessError(400)
    const cmd = parsed.data, sheet = (await this.read(cmd.file)).getWorksheet('Members')
    assert(sheet)
    if (memberWorkbookColumns.some((key, i) => sheet.getRow(1).getCell(i + 1).text !== key) ||
      sheet.columnCount !== memberWorkbookColumns.length) throw new AccessError(400)
    const rows: WorkbookResult[] = [], office = new EnterpriseOffice(this.directory, this.group)
    for (let line = 2; line <= sheet.rowCount; line++) {
      if (cmd.lines && !cmd.lines.includes(line)) continue
      const row = sheet.getRow(line); if (!row.hasValues) continue
      const form = new URLSearchParams({ requestId: rowId(cmd.requestId, line) })
      const invalid = memberWorkbookColumns.some((key, i) => {
        const value = row.getCell(i + 1).value
        if (value != null && typeof value !== 'string' && typeof value !== 'number' && !(key === 'joinedOn' && value instanceof Date)) return true
        form.set(key, value == null ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : key === 'password' ? row.getCell(i + 1).text : row.getCell(i + 1).text.trim())
        return false
      })
      if (invalid) { rows.push({ line, user: form.get('userId') ?? '', ok: false, reason: 'invalid-cell' }); continue }
      try {
        const result = await office.importMember(token, org, form)
        rows.push({ line, user: result.user, label: form.get('userId') || form.get('name') || result.user, ok: true, reason: 'saved' })
      } catch (error) {
        rows.push({ line, user: form.get('userId') ?? '', ok: false, reason: error instanceof MemberCreationError ? Object.entries(error.errors).map(([key, value]) => key + ':' + value).join(', ') : error instanceof AccessError ? String(error.status) : 'unconfirmed' })
      }
    }
    return { rows }
  }
}
