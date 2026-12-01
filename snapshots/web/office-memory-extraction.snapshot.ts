/** Keyless replay of a memory selection after correction, disablement and deletion. */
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

const directory = fileURLToPath(new URL('./office-memory-extraction', import.meta.url))
const mode = webSnapshotMode()

it.skipIf(mode === 'record' || process.platform === 'win32')('office memory extraction: opt-in tool and reviewed candidates', async () => {
  const target = join(directory, 'session.v4.jsonl')
  const exists = await access(target).then(() => true, () => false)
  if (!exists && mode !== 'refresh') throw new Error('Memory Session fixture is missing')
  const fixturePath = exists ? await selectedSessionFixture(join(directory, 'session.jsonl')) : undefined
  let expected = fixturePath === undefined ? undefined : await readFile(fixturePath, 'utf8')
  const prompt = expected === undefined ? 'Read only the latest Current explicitly saved memory snapshot. Reply with its fact texts verbatim, or NO_SAVED_FACTS when the list is empty. Do not use tools or earlier snapshots.' : fixtureUserPrompts(expected)[0]
  const result = await runOfficeProfile({ composition: 'overlay', scenario: 'memory-extraction', singleProcess: true,
    ...fixturePath === undefined ? {} : { fixture: fixturePath }, ...prompt === undefined ? {} : { prompt },
  })
  const receipt = result.receipt as { workspaceA: string; workspaceB: string; memoryIds: string[]; candidate: boolean; confirmed: boolean; disabled: boolean }
  expect(receipt).toMatchObject({ candidate: true, confirmed: true, disabled: true })
  expect(result.workspace).toEqual(await captureExpectedWorkspaceSnapshot(join(directory, 'workspace.expected')))
  const stableIdentity = (log: string): string => {
    let text = log.split(receipt.workspaceA).join('{{workspace:1}}').split(receipt.workspaceB).join('{{workspace:2}}')
    for (const [index, id] of receipt.memoryIds.entries()) text = text.split(id).join(`{{memory:${index + 1}}}`)
    return text
  }
  const actual = stableIdentity(normalizeWebSessionVolatiles(result.log, result.cwd))
  const context = fixtureContext(result.log)
  if (mode === 'refresh') {
    const prepared = prepareSessionSnapshotFixtureForComparison(actual)
    const fresh = scrubSessionSnapshot(stabilizeRefreshLog(prepared, expected ?? prepared, [], context))
      .split('memory-task-a').join('{{session:1}}').split(result.home).join('{{harnessHome}}')
    const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds([fresh], [expected ?? fresh]))[0]
    if (stable === undefined) throw new Error('Memory Session normalization is empty')
    expected = tokenizeSessionFixtureCwd(stable)
    await writeFile(join(directory, `session.v${sessionHeaderVersion(result.log)}.jsonl`), expected)
  }
  if (expected === undefined) throw new Error('Memory Session fixture is missing')
  const normalize = (log: string): string | undefined => normalizeSessionSnapshots(
    [stableIdentity(normalizeWebSessionVolatiles(log))], fixtureContext(log),
  )[0]?.split(result.home).join('{{harnessHome}}')
  expect(normalize(result.log)).toBe(normalize(expected))
  const system = normalizedSystemPrompts(actual, context)
  const schemas = normalizedToolSchemas(actual, context)
  if (system[0] === undefined || schemas[0] === undefined) throw new Error('Memory model request is missing')
  for (const [name, content] of Object.entries({
    'system-prompt.expected.md': formatSystemPromptSnapshot(system[0], system.slice(1)),
    'tool-schemas.expected.json': formatToolSchemasSnapshot(schemas[0], schemas.slice(1)),
  })) {
    const path = join(directory, name)
    if (mode === 'refresh') await writeFile(path, content)
    expect(content).toBe(await readFile(path, 'utf8'))
  }
})
