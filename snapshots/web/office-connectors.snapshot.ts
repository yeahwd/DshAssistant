/** Keyless replay of connection tools and uncertain writes. */
import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import {
  captureExpectedWorkspaceSnapshot, fixtureContext, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  normalizeSessionSnapshots, normalizedSystemPrompts, normalizedToolSchemas, redactSessionSnapshotIds,
  scrubSessionSnapshot, sessionHeaderVersion, stabilizeFixtureMessageIds, stabilizeRefreshLog, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'
import { prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'
import { fixtureUserPrompts, normalizeWebSessionVolatiles, selectedSessionFixture, webSnapshotMode } from '../../apps/web/tests/scaffold.ts'
import { runOfficeProfile } from '../../apps/cli/tests/profiles/office/harness.ts'

const directory = fileURLToPath(new URL('./office-connectors', import.meta.url))
const mode = webSnapshotMode()

it.skipIf(mode === 'record' || process.platform === 'win32')('office connections: redacted read and uncertain write', async () => {
  const target = join(directory, 'session.v4.jsonl')
  const exists = await access(target).then(() => true, () => false)
  if (!exists && mode !== 'refresh') throw new Error('Connection Session fixture is missing')
  const fixturePath = exists ? await selectedSessionFixture(join(directory, 'session.jsonl')) : undefined
  let expected = fixturePath === undefined ? undefined : await readFile(fixturePath, 'utf8')
  const prompt = expected === undefined ? 'Read a fixture item and submit one write. If its result is unknown, stop and report it.' : fixtureUserPrompts(expected)[0]
  const result = await runOfficeProfile({ composition: 'overlay', scenario: 'connectors', singleProcess: true,
    ...fixturePath === undefined ? {} : { fixture: fixturePath }, ...prompt === undefined ? {} : { prompt },
  })
  const receipt = result.receipt as { tokensExcluded: boolean; unknownWriteBlocked: boolean }
  expect(receipt.tokensExcluded).toBe(true)
  expect(receipt.unknownWriteBlocked).toBe(true)
  expect(result.workspace).toEqual(await captureExpectedWorkspaceSnapshot(join(directory, 'workspace.expected')))
  const actual = normalizeWebSessionVolatiles(result.log, result.cwd)
  const context = fixtureContext(result.log)
  if (mode === 'refresh') {
    const prepared = prepareSessionSnapshotFixtureForComparison(actual)
    const fresh = scrubSessionSnapshot(stabilizeRefreshLog(prepared, expected ?? prepared, [], context))
      .split('connector-task').join('{{session:1}}').split(result.home).join('{{harnessHome}}')
    const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds([fresh], [expected ?? fresh]))[0]
    if (stable === undefined) throw new Error('Connection Session normalization is empty')
    expected = tokenizeSessionFixtureCwd(stable)
    await writeFile(join(directory, `session.v${sessionHeaderVersion(result.log)}.jsonl`), expected)
  }
  if (expected === undefined) throw new Error('Connection Session fixture is missing')
  const normalize = (log: string): string | undefined => normalizeSessionSnapshots(
    [normalizeWebSessionVolatiles(log)], fixtureContext(log),
  )[0]?.split(result.home).join('{{harnessHome}}')
  expect(normalize(result.log)).toBe(normalize(expected))
  const system = normalizedSystemPrompts(actual, context)
  const schemas = normalizedToolSchemas(actual, context)
  if (system[0] === undefined || schemas[0] === undefined) throw new Error('Expert model request is missing')
  for (const [name, content] of Object.entries({
    'system-prompt.expected.md': formatSystemPromptSnapshot(system[0], system.slice(1)),
    'tool-schemas.expected.json': formatToolSchemasSnapshot(schemas[0], schemas.slice(1)),
  })) {
    const path = join(directory, name)
    if (mode === 'refresh') await writeFile(path, content)
    expect(content).toBe(await readFile(path, 'utf8'))
  }
})
