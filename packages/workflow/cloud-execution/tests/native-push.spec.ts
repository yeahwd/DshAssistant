import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { connect, createServer, type ClientHttp2Session } from 'node:http2'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { apnsSender, fcmSender, pushDevice, pushProviders, pushSettings } from '../src/mobile/push-providers.ts'

it('sends only the task ID and a localized APNs alert over a reusable HTTP/2 connection', async () => {
  const server = createServer()
  const sessions = new Set<ClientHttp2Session>()
  onTestFinished(async () => {
    for (const session of sessions) session.destroy()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      }),
    )
  })
  const messages: { path: unknown; topic: unknown; collapse: unknown; body: unknown }[] = []
  const responses = [200, 410, 429]
  server.on('stream', (stream, headers) => {
    let body = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string) => {
      body += chunk
    })
    stream.on('end', () => {
      messages.push({
        path: headers[':path'],
        topic: headers['apns-topic'],
        collapse: headers['apns-collapse-id'],
        body: JSON.parse(body),
      })
      stream.respond({ ':status': responses.shift()!, 'retry-after': '120' })
      stream.end('{}')
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected test port')
  const sender = apnsSender('org.example.work', 10000, () => {
    const session = connect('http://127.0.0.1:' + String(address.port))
    sessions.add(session)
    return session
  })
  onTestFinished(() => {
    sender.close()
  })
  const issue = () => sender.send('01ab', task, new AbortController().signal, authorize)
  const task = randomUUID(),
    authorize = vi.fn()
  expect(await issue()).toEqual({ state: 'accepted' })
  expect(await issue()).toEqual({ state: 'invalid-device' })
  expect(await issue()).toEqual({ state: 'retry', afterMs: 120000 })
  expect(messages[0]).toEqual({
    path: '/3/device/01ab',
    topic: 'org.example.work',
    collapse: task,
    body: { aps: { alert: { 'loc-key': 'TASK_READY' } }, taskId: task },
  })
  expect(authorize).toHaveBeenCalledTimes(3)
  expect(sessions.size).toBe(1)
})

it('uses scoped FCM data messages, reloads the OAuth bearer, and distinguishes explicit rejection from uncertain delivery', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workplace-push-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'oauth')
  await writeFile(file, 'first-token')
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ name: 'projects/dsh-test/messages/1' }))
    .mockResolvedValueOnce(new Response('{}', { status: 401 }))
    .mockResolvedValueOnce(Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 }))
    .mockRejectedValueOnce(new Error('connection closed'))
  const sender = await fcmSender({ projectId: 'dsh-test', accessTokenFile: file }, 10000, request)
  onTestFinished(() => {
    sender.close()
  })
  const task = randomUUID(),
    authorize = vi.fn()
  const send = () => sender.send('FCM:device', task, new AbortController().signal, authorize)
  expect(await send()).toEqual({ state: 'accepted' })
  await writeFile(file, 'refreshed-token\n')
  expect(await send()).toEqual({ state: 'retry', afterMs: 0 })
  expect(await send()).toEqual({ state: 'invalid-device' })
  expect(await send()).toEqual({ state: 'unknown' })
  expect(authorize).toHaveBeenCalledTimes(4)
  const [url, options] = request.mock.calls[0]!
  expect(url).toBe('https://fcm.googleapis.com/v1/projects/dsh-test/messages:send')
  expect(options?.headers).toMatchObject({ authorization: 'Bearer first-token' })
  expect(request.mock.calls[1]![1]?.headers).toMatchObject({ authorization: 'Bearer refreshed-token' })
  if (typeof options?.body !== 'string') throw new Error('Missing FCM request body')
  expect(JSON.parse(options.body)).toEqual({
    message: { token: 'FCM:device', data: { taskId: task }, android: { priority: 'HIGH', ttl: '0s' } },
  })
  await expect(sender.send('FCM:device', task, AbortSignal.abort(), authorize)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(4)
  await writeFile(file, 'invalid bearer')
  await expect(send()).rejects.toThrow('Invalid FCM access token file')
  expect(request).toHaveBeenCalledTimes(4)
  await expect(
    pushProviders({
      ios: { certificateFile: file, privateKeyFile: file, bundleId: 'org.example.work', environment: 'sandbox' },
      retryMs: 1000,
      timeoutMs: 1000,
    }),
  ).rejects.toThrow()
})

it('validates deployment credentials and rejects malformed or extra device registration fields', () => {
  expect(pushSettings.safeParse({ timeoutMs: 1000, retryMs: 1000 }).success).toBe(false)
  expect(
    pushSettings.safeParse({
      timeoutMs: 1000,
      retryMs: 1000,
      android: {
        projectId: 'dsh-test',
        accessTokenFile: 'relative',
      },
    }).success,
  ).toBe(false)
  expect(pushDevice.safeParse({ platform: 'android', token: 'a b' }).success).toBe(false)
  expect(pushDevice.safeParse({ platform: 'ios', token: 'abc' }).success).toBe(false)
  expect(pushDevice.safeParse({ platform: 'ios', token: '12ab', org: 'other' }).success).toBe(false)
})
