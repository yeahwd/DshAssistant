/** Local TLS ingress with a one-run private trust root, forwarding only to the visitor listener. */
import { createServer, get } from 'node:https'
import { request } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function tlsVisitor(root, upstreamPort) {
  const key = join(root, 'tls-key.pem'),
    ca = join(root, 'tls-cert.pem')
  await promisify(execFile)('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=DNS:localhost',
    '-keyout',
    key,
    '-out',
    ca,
  ])
  const cert = await readFile(ca)
  let routed = true
  const server = createServer({ key: await readFile(key), cert }, (req, res) => {
    if (!routed) {
      res.writeHead(404).end()
      return
    }
    const client = request(
      { host: '127.0.0.1', port: upstreamPort, path: req.url, method: req.method, headers: { host: req.headers.host } },
      (up) => {
        res.writeHead(up.statusCode, up.headers)
        up.pipe(res)
      },
    )
    client.on('error', () => res.writeHead(503).end())
    client.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'https://localhost:' + server.address().port
  return {
    origin,
    ca,
    setRouted(value) {
      routed = value
    },
    read(path) {
      return new Promise((resolve, reject) => {
        const req = get(origin + path, { ca: cert }, async (res) => {
          try {
            const tls = res.socket.authorized
            const chunks = []
            for await (const chunk of res) chunks.push(chunk)
            resolve({
              status: res.statusCode,
              body: Buffer.concat(chunks).toString('utf8'),
              tls,
            })
          } catch (error) {
            reject(error)
          }
        })
        req.on('error', reject)
      })
    },
    async close() {
      const done = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await done
    },
  }
}
