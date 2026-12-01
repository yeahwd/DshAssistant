/** No paid submissions: controlled provider failures, downloads and polling. */
import { readFile } from 'node:fs/promises'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { mediaReceipts, findReceipt } from '../src/media-receipts.ts'
import { afterEach, expect, it, vi } from 'vitest'
import { collectVideo, downloadVideo, generateFile, inspectMedia, submitVideo } from '../src/minimax-media.ts'

const options = () => ({ signal: new AbortController().signal, maxBytes: 1024 * 1024 })
const origin = 'https://public.example'
const json = (fields: object) => Response.json({ base_resp: { status_code: 0 }, ...fields })
afterEach(() => { vi.unstubAllGlobals() })

it('rejects remote errors, oversized inputs and incomplete media', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ base_resp: { status_code: 1008 } }))
    .mockResolvedValueOnce(new Response('too large', { headers: { 'content-length': '1048577' } }))
    .mockResolvedValueOnce(new Response('<html>login required</html>'))
  vi.stubGlobal('fetch', fetch)
  await expect(generateFile('image', 'leaf', 'image-01', 'fixture', options())).rejects.toThrow('1008')
  await expect(downloadVideo(origin, [origin], options())).rejects.toThrow('byte limit')
  await expect(downloadVideo(origin, [origin], options())).rejects.toThrow('format')
  expect(() => inspectMedia('video', Buffer.from('0000000766747970', 'hex'), 1024)).toThrow('format')
})

it('requires an approved HTTPS origin before fetching and follows no redirects', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302 }))
  vi.stubGlobal('fetch', fetch)
  for (const url of ['http://public.example/video', 'https://other.example/video', 'https://user@public.example/video']) {
    await expect(downloadVideo(url, [origin], options())).rejects.toThrow('origin')
  }
  expect(fetch).not.toHaveBeenCalled()
  await expect(downloadVideo(origin, [origin], options())).rejects.toThrow()
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error', credentials: 'omit' })
})

it('keeps accepted jobs separate from files and stops polling on cancellation', async () => {
  const controller = new AbortController()
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(json({ task_id: 'one-job' })).mockImplementationOnce(() => {
    controller.abort()
    return Promise.resolve(json({ status: 'Processing' }))
  }).mockResolvedValueOnce(json({ status: 'Fail' }))
  vi.stubGlobal('fetch', fetch)
  expect(await submitVideo('leaf', 'model', 'fixture', options())).toBe('one-job')
  await expect(collectVideo('one-job', 'fixture', [origin], 1000, { ...options(), signal: controller.signal })).rejects.toThrow()
  await expect(collectVideo('one-job', 'fixture', [origin], 1, options())).rejects.toThrow('failed')
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

it('opens a completed provider file without passing its credential to the CDN', async () => {
  const bytes = await readFile(new URL('../../../../apps/web/tests/fixtures/office-media/video.mp4', import.meta.url))
  const fetch = vi.fn().mockResolvedValueOnce(json({ status: 'Queueing' })).mockResolvedValueOnce(json({ status: 'Success', file_id: 'file' }))
    .mockResolvedValueOnce(json({ file: { download_url: origin + '/video' } })).mockResolvedValueOnce(new Response(new Uint8Array(bytes)))
  vi.stubGlobal('fetch', fetch)
  expect((await collectVideo('one-job', 'fixture', [origin], 1, options())).bytes.equals(bytes)).toBe(true)
  expect(fetch.mock.calls.at(-1)?.[1]).not.toHaveProperty('headers')
})

it('restores a pending call from a checkpoint and excludes inherited, failed and unrelated calls', () => {
  const id = SessionId('creative'), callId = ToolCallId('leaf')
  const session = Session.create(id, [], { id, version: SESSION_FORMAT_VERSION, isSeeded: false, createdAt: 0 })
  const start = session.append('tool/call', { turn: 1, step: 0, name: 'office_media_video', callId, arguments: '{}' })
  const message = createToolResultMessage({ callId, content: [{ type: 'text', text: '{"brief":"leaf","job":"receipt"}' }], isError: false })
  const end = session.append('tool/result', { turn: 1, step: 0, message }, { surfaceOp: 'append' })
  const initial = { calls: {}, inherited: 0 }
  const checkpoint = mediaReceipts.stateSchema.parse(JSON.parse(JSON.stringify(mediaReceipts.apply(initial, start))))
  const restored = mediaReceipts.apply(checkpoint, end)
  expect(findReceipt(restored, callId, 'office_media_video').job).toBe('receipt')
  expect(restored).toEqual([start, end].reduce((state, event) => mediaReceipts.apply(state, event), initial))
  expect(() => findReceipt(restored, callId, 'office_media_image')).toThrow('source')
  expect(() => findReceipt(mediaReceipts.apply(checkpoint, { ...end, data: { ...end.data, message: { ...message, isError: true } } }),
    callId, 'office_media_video')).toThrow('source')
  expect([start, end].reduce((state, event) => mediaReceipts.apply(state, event), { ...initial, inherited: 100 }).calls).toEqual({})
  expect(mediaReceipts.apply(restored, { ...start, data: { ...start.data, name: 'other' } }).calls).toEqual({})
})
