/** Cost approval, immutable output files and native playback in the installed Office preset. */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished, vi } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, writeComposerDraft } from './support.ts'

const office = fileURLToPath(new URL('../../../packages/bundle/office-app', import.meta.url))
it('confirms each generation, previews the saved files and preserves the original for a revision', { timeout: 150000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'office-media-'))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  for (const kind of ['IMAGE', 'AUDIO', 'VIDEO', 'DOWNLOAD']) vi.stubEnv('DSH_OFFICE_MEDIA_' + kind, '1')
  vi.stubEnv('MINIMAX_CN_API_KEY', 'fixture-media-credential')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const assets = new URL('./fixtures/office-media/', import.meta.url)
  const [image, audio, video] = await Promise.all(['image.jpg', 'audio.mp3', 'video.mp4'].map(name => readFile(new URL(name, assets))))
  const requests: string[] = []
  const downloadStarted = Promise.withResolvers<undefined>()
  const downloadAborted = Promise.withResolvers<undefined>()
  const original = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.href === 'https://mdn.github.io/controlled-office-media-test.mp4') {
      const signal = init?.signal
      if (!signal) throw new Error('Missing download cancellation')
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new Uint8Array([0, 0, 0, 24]))
        signal.addEventListener('abort', () => { controller.error(signal.reason); downloadAborted.resolve(undefined) }, { once: true })
        downloadStarted.resolve(undefined)
      } }))
    }
    if (url.hostname === 'video-product.cdn.minimaxi.com') return new Response(new Uint8Array(video!))
    if (url.hostname !== 'api.minimaxi.com') return original(input, init)
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-media-credential')
    requests.push(url.pathname)
    const base_resp = { status_code: 0 }
    switch (url.pathname) {
      case '/v1/image_generation': return Response.json({ base_resp, data: { image_base64: [image!.toString('base64')] } })
      case '/v1/t2a_v2': return Response.json({ base_resp, data: { audio: audio!.toString('hex'), status: 2 } })
      case '/v1/video_generation': return Response.json({ base_resp, task_id: 'fixture-video-job' })
      case '/v1/query/video_generation': return Response.json({ base_resp, status: 'Success', file_id: 'fixture-file' })
      case '/v1/files/retrieve': return Response.json({ base_resp, file: { download_url: 'https://video-product.cdn.minimaxi.com/media.mp4' } })
      default: throw new Error('Unexpected media request')
    }
  })
  onTestFinished(() => { vi.restoreAllMocks() })
  const replay = join(temp, 'responses.json')
  const reply = { kind: 'chunks', chunks: [{ type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'Task settled.' } }, { type: 'finish', reason: { kind: 'stop' } }] }
  const cases = [
    ['denied', 'image', 'A leaf'], ['cover', 'image', 'A leaf'], ['revision', 'image', 'Warmer colours', 'cover'],
    ['speech', 'audio', '今天下午三点开会。'], ['job', 'video', 'Wind in the leaves'], ['clip', 'video_collect', 'job'],
    ['video-revision', 'video', 'Slow motion', 'clip'],
    ['stop-download', 'download', 'https://mdn.github.io/controlled-office-media-test.mp4', 'Self-authored test bytes'],
  ] as const
  await writeFile(replay, JSON.stringify(cases.flatMap(([id, name, input, source]) => [{ kind: 'chunks', chunks: [
    { type: 'block-start', index: 0, blockType: 'tool-call' }, { type: 'block-end', index: 0, block: {
      type: 'tool-call', id, name: 'office_media_' + name, arguments: JSON.stringify({ input, source }) } },
    { type: 'finish', reason: { kind: 'tool-calls' } }] }, ...(name === 'download' ? [] : [reply])])))
  const scaffold = await launchWebScaffold({
    agentPresets: { default: 'office' },
    extraOverlayPath: [join(office, 'cordis.patch.yml'), fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))],
    extraInstallAnchors: [join(office, 'package.json')], replayOverride: replay, compareReplaySession: false,
    replayFixture: fileURLToPath(new URL('../../../snapshots/web/office-preset/session.v4.jsonl', import.meta.url)) })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 920 } })
  page.setDefaultTimeout(12000)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-input]').first()
  let count = 0
  let lastPath = ''
  for (const [id, kind] of cases) {
    const settled = scaffold.whenTurnSettled()
    await writeComposerDraft(page, composer, id)
    await composer.press('Enter')
    if (kind !== 'video_collect') {
      const panel = page.locator('[data-approval-key]')
      await panel.getByText(kind === 'download' ? /Save this public video/ : /MiniMax may charge/).first().waitFor()
      if (id === 'cover' && process.env.DSH_S22_CAPTURE_DIR) await page.screenshot({ path: join(process.env.DSH_S22_CAPTURE_DIR, 'cost.png') })
      await panel.getByRole('button', { name: id === 'denied' ? /reject|deny/i : 'Allow once' }).click()
    }
    if (kind === 'download') {
      await downloadStarted.promise
      await page.getByRole('button', { name: 'Stop generating', exact: true }).click()
      await downloadAborted.promise
    }
    const owner = scaffold.ctx.agents.get(await settled)!
    const events = owner.session.snapshotEvents()
    if (kind === 'download') {
      expect(events.filter(e => e.type === 'deliverables/presented')).toHaveLength(count)
      expect((await readdir(dirname(lastPath))).filter(name => name.startsWith('media-'))).toHaveLength(count)
      expect(events.some(e => e.type === 'turn/end' && e.data.reason.kind === 'aborted')).toBe(true)
      break
    }
    const result = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === id)
    if (result?.type !== 'tool/result') throw new Error('Missing media result for ' + id)
    expect(result.data.message.isError, JSON.stringify(result.data.message.content)).toBe(id === 'denied')
    if (id === 'denied') expect(requests).toHaveLength(0)
    const delivery = events.find(e => e.type === 'deliverables/presented' && e.data.callId === id)
    if (id === 'video-revision') expect(JSON.stringify(result.data.message.content)).toContain('Requested revision: Slow motion')
    if (id === 'denied' || kind === 'video') { expect(delivery).toBeUndefined(); continue }
    if (delivery?.type !== 'deliverables/presented') throw new Error('Missing media delivery')
    const file = delivery.data.files[0]!
    lastPath = file.path
    expect(await readFile(file.path)).toEqual(kind === 'audio' ? audio : kind === 'video_collect' ? video : image)
    const cards = page.locator('[data-presented-file]')
    await expect.poll(() => cards.count()).toBe(++count)
    await cards.last().locator('button').first().click()
    const preview = page.locator('[data-textpreview-url]').last()
    if (kind === 'audio' || kind === 'video_collect') {
      const media = preview.locator(kind === 'audio' ? 'audio' : 'video')
      await expect.poll(() => media.evaluate((el: HTMLMediaElement) => el.duration)).toBeGreaterThan(1)
      await media.evaluate((el: HTMLMediaElement) => { el.muted = true; return el.play() })
      await expect.poll(() => media.evaluate((el: HTMLMediaElement) => el.currentTime)).toBeGreaterThan(0)
    } else {
      await expect.poll(() => preview.locator('img').last().evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1024)
    }
    if (process.env.DSH_S22_CAPTURE_DIR) {
      await page.evaluate(() => Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => undefined))))
      await page.screenshot({ path: join(process.env.DSH_S22_CAPTURE_DIR, id + '.png') })
    }
  }
})
