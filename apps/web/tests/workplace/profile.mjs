/** Isolated source or built public Web profile with the workplace overlay installed. */
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = fileURLToPath(new URL('../../../../', import.meta.url))
export async function launchProfile(root, { fixture, source = false, sessionTtlMs } = {}) {
  const home = join(root, 'home'),
    cwd = join(root, 'project'),
    profile = join(home, 'profiles/web')
  const dep = '@deepseek-ai/dsh-workplace-identity',
    pkg = join(repo, 'packages/identity/workplace-identity')
  await mkdir(join(profile, 'node_modules/@deepseek-ai'), { recursive: true })
  await mkdir(cwd, { recursive: true })
  try {
    await symlink(pkg, join(profile, 'node_modules', dep), 'dir')
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { [dep]: 'link:' + pkg },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
    }),
  )
  for (const name of ['cordis.yml', 'cordis.patch.yml']) await writeFile(join(profile, name), '[]\n')
  const observer = join(root, 'observe.yml')
  await writeFile(
    observer,
    JSON.stringify([
      ...(sessionTtlMs === undefined ? [] : [{
        id: 'workplace-identity',
        config: { accountsFile: join(root, 'accounts.json'), identityMode: 'local', port: 0, sessionTtlMs, maxSessions: 100, maxBodyBytes: 8192 },
      }]),
      { id: 'session-title-llm', disabled: true },
      {
        insert: [
          {
            id: 'workplace-observer',
            required: true,
            name: pathToFileURL(join(repo, 'apps/cli/tests/profiles/workplace/observer.mjs')).href,
            config: { cwd, fixture },
          },
        ],
      },
    ]),
  )
  const child = fork(
    join(repo, source ? 'apps/cli/src/bin.ts' : 'apps/cli/lib/bin.js'),
    [
      '--profile',
      'web',
      '--patch',
      join(repo, 'apps/cli/config/examples/workplace-identity.patch.yml'),
      '--patch',
      join(repo, 'apps/web/tests/pin-browse-picker.overlay.yml'),
      '--patch',
      observer,
      '--no-open',
      '--port',
      '0',
    ],
    {
      cwd,
      execArgv: source ? ['--import', import.meta.resolve('tsx/esm')] : [],
      silent: true,
      env: {
        ...process.env,
        DSH_HOME: home,
        DSH_WORKPLACE_PORT: '0',
        DSH_AGENTS_HOME: join(root, 'agents'),
        DSH_BUNDLED_SKILL_DIR: join(root, 'skills'),
        DSH_WORKPLACE_ACCOUNTS_FILE: join(root, 'accounts.json'),
        DSH_TELEMETRY_DISABLED: '1',
        TSX_TSCONFIG_PATH: join(repo, 'tsconfig.json'),
        DEEPSEEK_API_KEY: '',
        MINIMAX_CN_API_KEY: '',
        TMUX: '',
        TMUX_PANE: '',
      },
    },
  )
  let diagnostics = ''
  for (const stream of [child.stderr, child.stdout])
    stream.on('data', (chunk) => {
      diagnostics = (diagnostics + chunk.toString().replace(/([?&]token=)[^\s&]+/gu, '$1[redacted]')).slice(-8000)
    })
  const exited = once(child, 'exit')
  const timer = setTimeout(() => child.kill('SIGKILL'), 90000)
  exited.finally(() => clearTimeout(timer))
  const next = async () =>
    Promise.race([
      once(child, 'message').then(([msg]) => msg),
      exited.then(([code, signal]) => {
        throw new Error('Profile exited: ' + code + ' ' + signal + ' ' + diagnostics)
      }),
    ])
  try {
    const ready = await next()
    if (!ready.ready) throw new Error('Missing profile readiness')
    let id = 0
    return {
      origin: ready.origin,
      cwd,
      home,
      async call(action, extra = {}) {
        const message = next()
        child.send({ id: ++id, action, ...extra })
        const result = await message
        if (result.id !== id || result.error) throw new Error(result.error ?? 'Unexpected fixture reply')
        return result.value
      },
      async close() {
        if (child.connected) child.send({ action: 'exit' })
        const [code, signal] = await exited
        if (code !== 0 || signal) throw new Error('Unclean profile exit: ' + code + ' ' + signal + ' ' + diagnostics)
      },
    }
  } catch (error) {
    child.kill('SIGKILL')
    await exited
    throw error
  }
}
