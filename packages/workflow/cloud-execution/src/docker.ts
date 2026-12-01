/** Docker Engine v1.45 adapter. Only the trusted control process opens the operator socket. */
import { request } from 'node:http'
import { z } from 'zod'
import { leaseIdSchema } from './provider.ts'
import type {
  WorkplaceLeaseId,
  WorkplaceDispatch,
  ExecutionProvider,
  WorkplaceWorkerObservation,
  WorkplaceWorkerSettings,
} from './provider.ts'

const label = 'ai.deepseek.dsh.workplace.lease'
const program = [
  'set -eu',
  'umask 077',
  'cd /work',
  'printf %s "$DOCUMENT" | base64 -d > input',
  'sleep "$DELAY"',
  'bytes=$(wc -c < input | tr -d " ")',
  'lines=$(wc -l < input | tr -d " ")',
  'words=$(wc -w < input | tr -d " ")',
  'sum=$(sha256sum input)',
  'sum=${sum%% *}',
  'report="$bytes $lines $words $sum"',
  'printf %s "$report" > report',
  'proof=$(printf %s "$CAPABILITY:$report" | sha256sum)',
  'printf "%s\\n%s\\n" "${proof%% *}" "$report"',
].join('\n')
const info = z.object({
  Id: z.string().regex(/^[a-f0-9]{64}$/u),
  Config: z.object({ Image: z.string(), Labels: z.record(z.string(), z.string()) }),
  State: z.object({ Status: z.string(), ExitCode: z.number(), StartedAt: z.string() }),
  RestartCount: z.number(),
})

/** Create a restricted container per attempt; container names and labels use server-minted IDs. */
export class DockerProvider implements ExecutionProvider {
  constructor(private readonly settings: Extract<WorkplaceWorkerSettings, { provider: 'docker' }>) {}
  private call(method: string, path: string, payload?: object) {
    const body = payload ? Buffer.from(JSON.stringify(payload)) : undefined
    return new Promise<{ status: number; data: Buffer }>((resolve, reject) => {
      const req = request(
        {
          socketPath: this.settings.socketPath,
          path: '/v1.45' + path,
          method,
          signal: AbortSignal.timeout(this.settings.timeoutMs),
          headers: body ? { 'content-type': 'application/json', 'content-length': body.length } : {},
        },
        (res) => {
          const chunks: Buffer[] = []
          let length = 0
          res.on('error', reject)
          res.on('data', (part: Buffer) => {
            length += part.length
            if (length > 1024 * 1024) {
              req.destroy(new Error('Excessive Docker response'))
              return
            }
            chunks.push(part)
          })
          res.on('end', () => { resolve({ status: res.statusCode ?? 0, data: Buffer.concat(chunks) }) })
        },
      )
      req.on('error', reject)
      req.end(body)
    })
  }
  private async checked(method: string, path: string, payload?: object) {
    const response = await this.call(method, path, payload)
    if (response.status < 200 || response.status >= 300)
      throw new Error('Docker operation returned ' + String(response.status))
    return response.data
  }
  async identity(): Promise<string> {
    const data = await this.checked('GET', '/info')
    return 'docker:' + z.object({ ID: z.string().min(1) }).parse(JSON.parse(data.toString())).ID
  }
  async resources(): Promise<ReadonlySet<WorkplaceLeaseId>> {
    const filters = encodeURIComponent(JSON.stringify({ label: [label] }))
    const response = await this.checked('GET', '/containers/json?all=true&filters=' + filters)
    const items = z.array(z.object({ Labels: z.record(z.string(), z.string()) })).parse(JSON.parse(response.toString()))
    const leases = new Set<WorkplaceLeaseId>()
    for (const item of items) {
      const id = leaseIdSchema.safeParse(item.Labels[label])
      if (id.success) leases.add(id.data)
    }
    return leases
  }
  /** Verify the immutable image is installed and cannot add unmanaged writable volumes. */
  async checkImage(): Promise<void> {
    const image = await this.checked('GET', '/images/' + this.settings.image + '/json')
    const { Config } = z
      .object({ Config: z.object({ Volumes: z.record(z.string(), z.unknown()).nullish() }) })
      .parse(JSON.parse(image.toString()))
    if (Object.keys(Config.Volumes ?? {}).length) throw new Error('Worker image declares unmanaged volumes')
  }
  async create(job: WorkplaceDispatch): Promise<void> {
    const s = this.settings
    await this.checked('POST', '/containers/create?name=dsh-job-' + job.lease, {
      Image: s.image,
      Entrypoint: ['/bin/sh', '-ec'],
      Cmd: [program],
      User: '65534:65534',
      WorkingDir: '/',
      Labels: { [label]: job.lease },
      Env: [
        'DOCUMENT=' + Buffer.from(job.text).toString('base64'),
        'CAPABILITY=' + job.secret,
        'DELAY=' + String(job.delaySeconds),
        'LC_ALL=C',
      ],
      NetworkDisabled: true,
      HostConfig: {
        NetworkMode: 'none',
        ReadonlyRootfs: true,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        PidsLimit: s.pidsLimit,
        Memory: s.memoryBytes,
        MemorySwap: s.memoryBytes,
        NanoCpus: s.nanoCpus,
        RestartPolicy: { Name: 'no' },
        Tmpfs: { '/work': 'rw,noexec,nosuid,nodev,uid=65534,gid=65534,mode=0700,size=' + String(s.workspaceBytes) },
        LogConfig: { Type: 'json-file', Config: { 'max-size': '16k', 'max-file': '1' } },
      },
    })
  }
  private async container(lease: WorkplaceLeaseId) {
    const r = await this.call('GET', '/containers/dsh-job-' + lease + '/json')
    if (r.status === 404) return null
    if (r.status !== 200) throw new Error('Cannot inspect worker environment')
    const item = info.parse(JSON.parse(r.data.toString()))
    if (!/^sha256:[0-9a-f]{64}$/u.test(item.Config.Image) || item.Config.Labels[label] !== lease)
      throw new Error('Worker lease ownership mismatch')
    return item
  }
  async start(lease: WorkplaceLeaseId): Promise<void> {
    const item = await this.container(lease)
    if (item?.State.Status !== 'created') throw new Error('Worker has already started or is unavailable')
    await this.checked('POST', '/containers/' + item.Id + '/start')
  }
  async observe(lease: WorkplaceLeaseId): Promise<WorkplaceWorkerObservation> {
    const item = await this.container(lease)
    if (!item) return { state: 'missing' }
    if (item.RestartCount !== 0) return { state: 'lost' }
    if (item.State.Status === 'created') return { state: 'created' }
    if (item.State.Status === 'running') return { state: 'running', startedAt: item.State.StartedAt }
    if (item.State.Status !== 'exited' || item.State.ExitCode !== 0) return { state: 'lost' }
    const data = await this.checked('GET', '/containers/' + item.Id + '/logs?stdout=1&stderr=0')
    let receipt = ''
    for (let offset = 0; offset < data.length; ) {
      if (data.length - offset < 8 || data[offset] !== 1) return { state: 'lost' }
      const end = offset + 8 + data.readUInt32BE(offset + 4)
      if (end > data.length) return { state: 'lost' }
      receipt += data.toString('ascii', offset + 8, end)
      offset = end
    }
    return { state: 'exited', startedAt: item.State.StartedAt, receipt }
  }
  async release(lease: WorkplaceLeaseId): Promise<void> {
    const item = await this.container(lease)
    if (item) await this.checked('DELETE', '/containers/' + item.Id + '?force=true&v=true')
  }
}
