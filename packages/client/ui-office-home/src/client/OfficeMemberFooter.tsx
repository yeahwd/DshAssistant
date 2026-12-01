/** The sidebar shows only membership verified by the current desktop session. */
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { OfficeMember, OfficeMemberBridge } from '../index.ts'
import css from './OfficeHome.module.css'

const initials = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** @param props Sidebar width, account subscription and localized role labels. @returns The current workplace identity. */
export function OfficeMemberFooter({ account, wide, t }: PropsLocale<'officeHome'> & { account: OfficeMemberBridge; wide: boolean }) {
  const [member, setMember] = useState<OfficeMember | null>(null)
  useEffect(() => account.watch(setMember), [account])
  if (!member) return null
  const role = t(member.role === 'admin' ? 'account.admin' : 'account.member')
  const label = [member.user, member.company, role].join(' · ')
  return <div className={css.account} data-office-member="" data-wide={wide} role="group"
    aria-label={label} title={label} tabIndex={wide ? undefined : 0}>
    <span aria-hidden="true" className={css.avatar}>{initials.segment(member.user).containing(0)?.segment.toLocaleUpperCase()}</span>
    {wide && <div className={css.identity}><strong>{member.user}</strong><small>{member.company} · {role}</small></div>}
  </div>
}
