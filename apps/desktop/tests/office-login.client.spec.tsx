// @vitest-environment jsdom
/** Workspace account entry is available without public authentication or a model key. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { OfficeLogin } from '../src/client/OfficeLogin.tsx'
import { resolveDesktopLocale } from '../src/locale.ts'

afterEach(cleanup)

it('shows the deployment and only the two workplace credential fields', () => {
  render(<OfficeLogin api={{ ...resolveDesktopLocale('zh-CN'), origin: 'https://office.example.org',
    verificationLost: false, signIn: vi.fn() }} />)
  expect(screen.getByRole('main').textContent).toMatchInlineSnapshot('"集团账号登录https://office.example.org用户名密码登录"')
  expect(screen.getByLabelText('密码').getAttribute('type')).toBe('password')
  expect(screen.getAllByRole('button')).toHaveLength(1)
})

it('explains a lost session on returning to the login form', () => {
  const locale = resolveDesktopLocale('en')
  render(<OfficeLogin api={{ ...locale, origin: 'https://office.example.org', verificationLost: true, signIn: vi.fn() }} />)
  expect(screen.getByRole('alert').textContent).toBe(locale.messages.officeUnavailable)
})
