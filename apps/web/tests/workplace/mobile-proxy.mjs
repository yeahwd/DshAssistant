/** Temporary TLS virtual host using the worker bundle's operator configuration. */
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { get } from 'node:https'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const packaged = fileURLToPath(
  new URL('../../../../packages/bundle/workplace-worker/mobile-httpd.conf', import.meta.url),
)

async function freePort() {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve, reject) => socket.close((error) => (error ? reject(error) : resolve())))
  return port
}

/** Issue a request through TLS using only the private certificate authority of this test. */
export function mobileRequest(url, ca, options = {}) {
  return new Promise((resolve, reject) => {
    const req = get(url, { ca, ...options, signal: AbortSignal.timeout(5000) }, (res) => {
      const authorized = res.socket.authorized
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode, bytes: Buffer.concat(chunks), authorized }))
    })
    req.on('error', reject)
  })
}

/** Start the same Apache routing rules a phone uses, with an isolated local certificate and listener. */
export async function startMobileProxy({ root, jobs }) {
  const dir = await mkdtemp(join(root, 'mobile-edge-'))
  const httpd = process.env.DSH_TEST_HTTPD ?? '/usr/sbin/httpd'
  const modDir = process.env.DSH_TEST_HTTPD_MODULES ?? '/usr/libexec/apache2'
  const upstream = new URL(jobs)
  if (upstream.hostname !== '127.0.0.1' || upstream.protocol !== 'http:' || !upstream.port)
    throw new Error('Expected private worker origin')
  const files = {
    cert: join(dir, 'cert.pem'),
    key: join(dir, 'key.pem'),
    log: join(dir, 'error.log'),
    conf: join(dir, 'httpd.conf'),
  }
  await mkdir(join(dir, 'htdocs'))
  await mkdir(join(dir, 'logs'))
  await run('openssl', [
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
    'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-addext',
    'extendedKeyUsage=serverAuth',
    '-addext',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    '-keyout',
    files.key,
    '-out',
    files.cert,
  ])
  const ca = await readFile(files.cert)
  const { stdout: compiled } = await run(httpd, ['-l'])
  const modules = ['mpm_event', 'unixd', 'authz_core', 'proxy', 'proxy_http', 'headers', 'ssl']
  const loads = modules
    .filter((name) => !compiled.includes(name + '.c'))
    .map((name) => 'LoadModule ' + name + '_module "' + join(modDir, 'mod_' + name + '.so') + '"')
  const include = process.env.DSH_TEST_MOBILE_HTTPD_CONF ?? packaged
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort(),
      authority = '127.0.0.1:' + port,
      origin = 'https://' + authority
    const config = [
      'ServerRoot "' + dir + '"',
      'DefaultRuntimeDir "' + dir + '"',
      'Mutex "file:' + dir + '" default',
      ...loads,
      'ServerName 127.0.0.1',
      'Listen ' + authority,
      'PidFile "' + join(dir, 'httpd.pid') + '"',
      'ErrorLog "' + files.log + '"',
      'DocumentRoot "' + join(dir, 'htdocs') + '"',
      'Define DSHMobileAuthority ' + authority,
      'Define DSHWorkerPort ' + upstream.port,
      '<VirtualHost ' + authority + '>',
      'ServerName ' + authority,
      'SSLEngine on',
      'SSLCertificateFile "' + files.cert + '"',
      'SSLCertificateKeyFile "' + files.key + '"',
      'Include "' + include + '"',
      '</VirtualHost>',
      '',
    ].join('\n')
    await writeFile(files.conf, config)
    await run(httpd, ['-t', '-f', files.conf])
    const child = spawn(httpd, ['-X', '-f', files.conf], { stdio: ['ignore', 'ignore', 'pipe'] })
    let diagnostics = '',
      ended = false
    child.stderr.on('data', (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-1536)
    })
    const exit = once(child, 'exit').then(() => {
      ended = true
    })
    const close = async () => {
      if (!ended) child.kill('SIGTERM')
      await exit
    }
    try {
      const deadline = Date.now() + 8000
      while (!ended && Date.now() < deadline) {
        try {
          const ready = await mobileRequest(origin + '/private-route-probe', ca)
          if (ready.authorized && ready.status === 403) return { origin, ca, close }
        } catch (error) {
          if (!['ECONNREFUSED', 'ECONNRESET'].includes(error.code)) throw error
        }
        await delay(40)
      }
      const message = diagnostics + ' ' + (await readFile(files.log, 'utf8').catch(() => ''))
      if (ended && attempt < 2 && /address already in use/iu.test(message)) continue
      throw new Error('Private mobile TLS listener unavailable: ' + message.slice(-1600))
    } catch (error) {
      await close()
      throw error
    }
  }
  throw new Error('No available port for the mobile test listener')
}
