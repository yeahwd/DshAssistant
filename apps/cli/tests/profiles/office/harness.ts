/** Isolated public-profile launches for the Office composition and its recorded Session. */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect } from 'vitest'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { captureWorkspaceSnapshot, type WorkspaceSnapshotEntry } from '@deepseek-ai/dsh-session-snapshot'

const repository = fileURLToPath(new URL('../../../../..', import.meta.url))

/** One supported profile composition to exercise. */
export interface OfficeProfileRun {
  /** Ordinary baseline, installed bundle, source overlay, or live enable/disable. */
  composition: 'ordinary' | 'bundle' | 'overlay' | 'lifecycle'
  /** User input, derived from the canonical Session in replay mode. */
  prompt?: string
  /** Exercise concurrent tasks and then reopen the same profile in a second process. */
  scenario?: 'library' | 'memory-extraction' | 'memory' | 'tasks' | 'experts' | 'skills' | 'connectors' | 'feishu' | 'automation'
  /** Skip the second process when replaying one canonical expert Session. */
  singleProcess?: boolean
  /** Require enterprise admission in the isolated office profile. */
  governed?: boolean
  /** Recorded model responses; omitted for a deterministic authored recording. */
  fixture?: string
  /** Manual macOS acceptance directory; the observer waits for an independently inspected native document. */
  nativeEvidence?: string
}

/**
 * Launch the real CLI with an isolated profile and return evidence after clean shutdown.
 * @param options - Composition and optional recorded task.
 * @returns Serialized receipt, persisted event capture, actual workspace bytes and its normalization path.
 */
export async function runOfficeProfile(options: OfficeProfileRun): Promise<{
  receipt: unknown
  log: string
  cwd: string
  artifact: string | undefined
  workspace: WorkspaceSnapshotEntry[]
  home: string
}> {
  // Permission checks need targets outside the platform-wide writable temporary roots.
  const parent = options.scenario === 'tasks' || options.scenario === 'skills' ? join(repository, '.artifacts') : tmpdir()
  await mkdir(parent, { recursive: true })
  const root = await realpath(await mkdtemp(join(parent, 'dsh-office-profile-')))
  try {
    const home = join(root, 'home')
    const cwd = join(root, 'workspace')
    const profile = join(home, 'profiles', 'web')
    await mkdir(join(profile, 'node_modules', '@deepseek-ai'), { recursive: true })
    await mkdir(cwd)
    await writeFile(join(cwd, 'keep.txt'), 'Keep this user file.\n')
    const officeDirectory = join(repository, 'packages/bundle/office-app')
    await symlink(officeDirectory, join(profile, 'node_modules/@deepseek-ai/dsh-office-app'), process.platform === 'win32' ? 'junction' : 'dir')
    const forgeDirectory = join(repository, 'packages/experimental/forge-bundle')
    if (options.scenario === 'tasks') await symlink(forgeDirectory, join(profile, 'node_modules/@deepseek-ai/dsh-experimental-forge-bundle'), process.platform === 'win32' ? 'junction' : 'dir')
    await writeFile(join(profile, 'package.json'), JSON.stringify({
      private: true, type: 'module',
      dependencies: { '@deepseek-ai/dsh-office-app': `link:${officeDirectory}`,
        ...(options.scenario === 'tasks' ? { '@deepseek-ai/dsh-experimental-forge-bundle': `link:${forgeDirectory}` } : {}) },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app',
        ...(options.composition === 'bundle' ? ['@deepseek-ai/dsh-office-app'] : [])] } },
    }))
    await writeFile(join(profile, 'cordis.yml'), '[]\n')
    await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
    const result = join(root, 'result.json')
    const log = join(root, 'session.jsonl')
    const patch = join(root, 'test.patch.yml')
    const driverConfig = { governed: options.governed, mode: options.composition, home, workspace: cwd, result, log,
      extraction: options.scenario === 'memory-extraction', singleProcess: options.singleProcess, prompt: options.prompt, fixture: options.fixture, nativeEvidence: options.nativeEvidence }
    const patches = [
      { id: 'session-title-llm', disabled: true },
      { id: 'llm-deepseek', disabled: true },
      { id: 'llm-deepseek-account', disabled: true },
      { id: 'llm-pi-ai', disabled: true },
      { insert: [{ id: 'office-profile-test', required: true, name: new URL(options.scenario === 'library' ? './fixtures/library-driver.mjs' : (options.scenario === 'memory' || options.scenario === 'memory-extraction') ? './fixtures/memory-driver.mjs' : options.scenario === 'automation' ? './fixtures/automation-driver.mjs' : options.scenario === 'feishu' ? './fixtures/feishu-driver.mjs' : options.scenario === 'connectors' ? './fixtures/connectors-driver.mjs' : options.scenario === 'skills' ? './fixtures/skills-driver.mjs' : options.scenario === 'experts' ? './fixtures/experts-driver.mjs' : options.scenario === 'tasks' ? './fixtures/tasks-driver.mjs' : './fixtures/driver.mjs', import.meta.url).href,
        config: driverConfig }] },
    ]
    await writeFile(patch, JSON.stringify(patches))
    const overlayArgs = options.composition === 'overlay'
      ? ['--patch', join(repository, 'apps/cli/config/examples/office.patch.yml')] : []
    const launch = resolveExampleLaunch({
      srcBin: join(repository, 'apps/cli/src/bin.ts'),
      sourceImport: 'tsx/esm',
      tsconfigPath: join(repository, 'tsconfig.json'),
      configArgs: ['--profile', 'web', ...overlayArgs, '--patch', patch, '--no-open', '--port', '0'],
      env: { DSH_WORKPLACE_GOVERNANCE: options.governed ? '1' : '', DSH_HOME: home, DSH_AGENTS_HOME: join(root, 'agents'), DSH_BUNDLED_SKILL_DIR: join(root, 'skills'),
        DSH_TELEMETRY_DISABLED: '1', TMUX: '', TMUX_PANE: '', DEEPSEEK_API_KEY: '', MINIMAX_CN_API_KEY: '',
        DSH_PRIMARY_RUNTIME: '', DSH_BUNDLED_PRIMARY_RUNTIME: '', DSH_BUNDLED_OFFICE_SKILLS: undefined,
        DSH_BUNDLED_OFFICE_CLI: undefined, DSH_BUNDLED_OFFICE_NODE: undefined,
        ...(options.scenario === 'tasks' ? {
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '', GIT_CONFIG_PARAMETERS: '', GIT_CONFIG_COUNT: '0',
          GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined,
          GIT_OBJECT_DIRECTORY: undefined, GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
        } : {}),
      },
    })
    const execute = async (): Promise<void> => {
      const child = execa(launch.command, launch.args, { cwd, env: launch.env, timeout: 90_000, killSignal: 'SIGKILL', reject: false })
      try {
        const output = await child
        const diagnostics = (output.stdout + '\n' + output.stderr).replace(/([?&]token=)[^\s&]+/gu, '$1[redacted]')
        expect(output.timedOut, diagnostics).toBe(false)
        expect(output.exitCode, diagnostics).toBe(0)
        expect(output.signal, diagnostics).toBeUndefined()
        expect(output.stderr).not.toMatch(/dsh: fatal|activation failed|failed to import|entry did not activate|Missing test service/u)
      } finally {
        child.kill('SIGKILL')
        await child
      }
    }
    await execute()
    if (options.scenario === 'tasks' || ((options.scenario === 'library' || options.scenario === 'memory-extraction' || options.scenario === 'memory' || options.scenario === 'experts' || options.scenario === 'skills' || options.scenario === 'connectors' || options.scenario === 'automation') && options.singleProcess !== true)) {
      await writeFile(patch, JSON.stringify([...patches, { id: 'office-profile-test', config: { ...driverConfig, phase: 'resume' } }]))
      await execute()
    }
    return {
      receipt: JSON.parse(await readFile(result, 'utf8')),
      log: options.composition === 'ordinary' || options.governed ? '' : await readFile(log, 'utf8'),
      cwd,
      home,
      workspace: await captureWorkspaceSnapshot(cwd),
      artifact: options.composition === 'ordinary' || options.scenario !== undefined
        ? undefined : await readFile(join(cwd, 'office-result.txt'), 'utf8'),
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
