/** Replay the office overlay through the shipped CLI and pin its assembled model input. */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import {
  captureExpectedWorkspaceSnapshot, fixtureContext, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  normalizeSessionSnapshots, normalizedSystemPrompts, normalizedToolSchemas, parseSnapshotManifest,
  redactSessionSnapshotIds, scrubSessionSnapshot, sessionHeaderVersion, stabilizeFixtureMessageIds, stabilizeRefreshLog,
  tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'
import { prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'
import {
  fixtureUserPrompts, normalizeWebSessionVolatiles, recordedSessionFixturePath, selectedSessionFixture, webSnapshotMode,
} from '../../apps/web/tests/scaffold.ts'
import { runOfficeProfile } from '../../apps/cli/tests/profiles/office/harness.ts'

const directory = fileURLToPath(new URL('./office-preset', import.meta.url))
const mode = webSnapshotMode()

// The pinned request contains Bash schemas; Windows composes PowerShell instead.
it.skipIf(mode === 'record' || process.platform === 'win32')('office preset: recorded file task and model input', async () => {
  const manifestPath = join(directory, 'snapshot.yml')
  const manifest = parseSnapshotManifest(await readFile(manifestPath, 'utf8'), manifestPath)
  expect(manifest).toMatchObject({ profile: 'web', recording: 'authored', header: { pin: true }, workspace: { final: true } })
  const fixturePath = await selectedSessionFixture(join(directory, 'session.jsonl'))
  let expected = await readFile(fixturePath, 'utf8')
  const prompts = fixtureUserPrompts(expected)
  expect(prompts).toHaveLength(1)
  const result = await runOfficeProfile({ composition: 'overlay', fixture: fixturePath, prompt: prompts[0] })
  expect(result.workspace).toEqual(await captureExpectedWorkspaceSnapshot(join(directory, 'workspace.expected')))
  const actual = normalizeWebSessionVolatiles(result.log, result.cwd)
  const context = fixtureContext(result.log)
  if (mode === 'refresh') {
    const prepared = prepareSessionSnapshotFixtureForComparison(actual)
    const fresh = scrubSessionSnapshot(stabilizeRefreshLog(prepared, expected, [], context))
      .split('office-profile-task').join('{{session:1}}').split(result.home).join('{{harnessHome}}')
    const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds([fresh], [expected]))[0]
    if (stable === undefined) throw new Error('Office capture has no primary Session')
    expected = tokenizeSessionFixtureCwd(stable)
    await writeFile(recordedSessionFixturePath(fixturePath, sessionHeaderVersion(result.log)), expected)
  }
  const normalize = (log: string): string | undefined => normalizeSessionSnapshots(
    [normalizeWebSessionVolatiles(log)], fixtureContext(log),
  )[0]?.split(result.home).join('{{harnessHome}}')
  expect(normalize(result.log)).toBe(normalize(expected))
  const system = normalizedSystemPrompts(actual, context)
  const schemas = normalizedToolSchemas(actual, context)
  if (system[0] === undefined || schemas[0] === undefined) throw new Error('Office model request is missing')
  const pins = {
    'system-prompt.expected.md': formatSystemPromptSnapshot(system[0], system.slice(1)),
    'tool-schemas.expected.json': formatToolSchemasSnapshot(schemas[0], schemas.slice(1)),
  }
  for (const [name, contents] of Object.entries(pins)) {
    const path = join(directory, name)
    if (mode === 'refresh') await writeFile(path, contents)
    expect(contents, name).toBe(await readFile(path, 'utf8'))
  }
})
