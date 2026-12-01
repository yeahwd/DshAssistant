// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { ModelCheck } from '../src/client/ModelCheck.tsx'
import { modelCheckOperations, type ModelCheckOperations } from '../src/client/model-check.ts'
import { en } from '../src/client/locales.ts'

const catalog: ModelCatalog = {
  default: { provider: 'test', model: 'text' }, routableProviders: ['test'], failures: [],
  groups: [{ id: 'test', name: 'Test', models: [
    { id: 'text', name: 'Text', inputModalities: ['text'], contextWindow: 4096 },
    { id: 'unknown', name: 'Unknown' },
    { id: 'vision', name: 'Vision', inputModalities: ['text', 'image'] },
  ] }],
}
const sid = 'check-task' as SessionId
const t: Parameters<typeof ModelCheck>[0]['t'] = key => key in en ? en[key as keyof typeof en] : key
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('distinguishes unsupported and unknown capabilities, and opens only an admitted test task', async () => {
  let finish: (value: Awaited<ReturnType<ModelCheckOperations['start']>>) => void = () => {}
  const checks: ModelCheckOperations = {
    catalog: vi.fn(async () => catalog),
    start: vi.fn<ModelCheckOperations['start']>(() => new Promise((resolve) => { finish = resolve })),
  }
  const openCheck = vi.fn()
  render(<ModelCheck checks={checks} openCheck={openCheck} t={t} />)
  const select = await screen.findByRole('combobox')
  expect(screen.getByText(en['check.imagesNo'])).toBeTruthy()
  expect(screen.getByText(en['check.context'].replace('{tokens}', '4096'))).toBeTruthy()
  fireEvent.change(select, { target: { value: JSON.stringify(['test', 'unknown']) } })
  expect(screen.getByText(en['check.imagesUnknown'])).toBeTruthy()
  expect(screen.getByText(en['check.contextUnknown'])).toBeTruthy()
  fireEvent.change(select, { target: { value: JSON.stringify(['test', 'vision']) } })
  expect(screen.getByText(en['check.imagesYes'])).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en['check.start'] }))
  expect((select as HTMLSelectElement).disabled).toBe(true)
  expect(openCheck).not.toHaveBeenCalled()
  expect(checks.start).toHaveBeenCalledWith({ provider: 'test', model: 'vision' }, en['check.prompt'])
  await act(async () => { finish({ kind: 'started', sessionId: sid }) })
  expect(openCheck).toHaveBeenCalledWith(sid)
})

it('retains a created task on refusal and never displays raw provider diagnostics', async () => {
  const checks: ModelCheckOperations = {
    catalog: async () => catalog,
    start: async () => ({ kind: 'failed', failure: 'selection', sessionId: sid }),
  }
  const openCheck = vi.fn()
  render(<ModelCheck checks={checks} openCheck={openCheck} t={t} />)
  fireEvent.click(await screen.findByRole('button', { name: en['check.start'] }))
  expect((await screen.findByRole('alert')).textContent).toBe(en['check.failure.selection'])
  fireEvent.click(screen.getByRole('button', { name: en['check.open'] }))
  expect(openCheck).toHaveBeenCalledWith(sid)
})

it('retries catalog failures and reports an uncertain submission without creating another task', async () => {
  const checks: ModelCheckOperations = {
    catalog: vi.fn().mockRejectedValueOnce(new Error('private provider diagnostic')).mockResolvedValue(catalog),
    start: vi.fn(async () => { throw new Error('secret upstream body') }),
  }
  render(<ModelCheck checks={checks} openCheck={vi.fn()} t={t} />)
  expect((await screen.findByRole('alert')).textContent).toBe(en['check.failure.catalog'])
  fireEvent.click(screen.getByRole('button', { name: en['check.refresh'] }))
  await screen.findByRole('combobox')
  fireEvent.click(screen.getByRole('button', { name: en['check.start'] }))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['check.failure.submission']) })
  expect(checks.start).toHaveBeenCalledOnce()
  expect(document.body.textContent).not.toContain('secret upstream body')
})

it('does not navigate when settings are closed during admission', async () => {
  let finish: (value: Awaited<ReturnType<ModelCheckOperations['start']>>) => void = () => {}
  const checks: ModelCheckOperations = { catalog: async () => catalog, start: () => new Promise((resolve) => { finish = resolve }) }
  const openCheck = vi.fn()
  const view = render(<ModelCheck checks={checks} openCheck={openCheck} t={t} />)
  fireEvent.click(await screen.findByRole('button', { name: en['check.start'] }))
  view.unmount()
  await act(async () => { finish({ kind: 'started', sessionId: sid }) })
  expect(openCheck).not.toHaveBeenCalled()
})

it.each(['create', 'selection', 'submission', 'none'] as const)('stops dependent operations after %s refusal', async (failure) => {
  const getRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto)
  vi.stubGlobal('crypto', { getRandomValues })
  const ctx = new Context()
  const rejected = { ok: false, error: { code: 'refused', message: 'never-show-this-secret', data: {} } }
  const remote = {
    modelCatalog: vi.fn(async () => ({ ok: true, value: catalog })),
    create: vi.fn(async () => failure === 'create' ? rejected : { ok: true, value: { sessionId: sid } }),
    selectModel: vi.fn(async () => failure === 'selection' ? rejected : { ok: true, value: { selected: catalog.default } }),
    prompt: vi.fn(async () => failure === 'submission' ? rejected : { ok: true, value: { accepted: true } }),
  }
  ctx.provide('remote', { session: remote })
  try {
    const operations = modelCheckOperations(ctx)
    expect(await operations.catalog()).toEqual(catalog)
    const result = await operations.start(catalog.default, en['check.prompt'])
    if (failure === 'none') expect(result).toEqual({ kind: 'started', sessionId: sid })
    else expect(result).toMatchObject({ kind: 'failed', failure })
    expect(JSON.stringify(result)).not.toContain('never-show-this-secret')
    expect(remote.selectModel).toHaveBeenCalledTimes(failure === 'create' ? 0 : 1)
    expect(remote.prompt).toHaveBeenCalledTimes(failure === 'create' || failure === 'selection' ? 0 : 1)
    if (failure === 'none') expect(remote.prompt).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: sid, content: [{ type: 'text', text: en['check.prompt'] }], mode: 'queue',
    }))
  } finally { await ctx.fiber.dispose() }
})

it('withdraws stale model choices when a refreshed catalog fails', async () => {
  const checks: ModelCheckOperations = {
    catalog: vi.fn().mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('offline')),
    start: vi.fn(),
  }
  render(<ModelCheck checks={checks} openCheck={vi.fn()} t={t} />)
  await screen.findByRole('combobox')
  fireEvent.click(screen.getByRole('button', { name: en['check.refresh'] }))
  await screen.findByRole('alert')
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByRole('button', { name: en['check.start'] }).hasAttribute('disabled')).toBe(true)
  expect(checks.start).not.toHaveBeenCalled()
})
