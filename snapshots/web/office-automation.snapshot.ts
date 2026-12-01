/** Keyless scheduled message replay and an independently checked workspace result. */
import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import {
  captureExpectedWorkspaceSnapshot, fixtureContext, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  normalizeSessionSnapshots, normalizedSystemPrompts, normalizedToolSchemas, redactSessionSnapshotIds,
  scrubSessionSnapshot, sessionHeaderVersion, stabilizeFixtureMessageIds, stabilizeRefreshLog, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'
import { parseSessionLog, prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'
import { normalizeWebSessionVolatiles, selectedSessionFixture, webSnapshotMode } from '../../apps/web/tests/scaffold.ts'
import { runOfficeProfile } from '../../apps/cli/tests/profiles/office/harness.ts'

const directory = fileURLToPath(new URL('./office-automation', import.meta.url))
const mode = webSnapshotMode()

it.skipIf(mode === 'record' || process.platform === 'win32')('office automation: scheduled local result', async () => {
  const target = join(directory, 'session.v4.jsonl')
  const exists = await access(target).then(() => true, () => false)
  if (!exists && mode !== 'refresh') throw new Error('Automation Session fixture is missing')
  const fixturePath = exists ? await selectedSessionFixture(join(directory, 'session.jsonl')) : undefined
  let expected = fixturePath === undefined ? undefined : await readFile(fixturePath, 'utf8')
  const framed = expected === undefined ? undefined : parseSessionLog(expected).flatMap(event => event.type === 'user/message' && event.data.source.kind === 'schedule'
    ? event.data.content.flatMap(block => block.type === 'text' && block.text.startsWith('[SCHEDULE REMINDER]') ? [block.text] : []) : [])[0]
  const promptLine = framed?.split('\n').find(line => line.startsWith('reminder_prompt_json: '))
  if (expected !== undefined && promptLine === undefined) throw new Error('Recorded scheduled instruction is missing')
  const parsed: unknown = promptLine === undefined ? undefined : JSON.parse(promptLine.slice('reminder_prompt_json: '.length))
  if (parsed !== undefined && typeof parsed !== 'string') throw new Error('Recorded instruction must be text')
  const prompt = parsed
  const result = await runOfficeProfile({ composition: 'overlay', scenario: 'automation', singleProcess: true,
    ...fixturePath === undefined ? {} : { fixture: fixturePath }, ...prompt === undefined ? {} : { prompt },
  })
  const receipt = result.receipt as { id: string; occurrenceAt: string; fileCreated: boolean }
  expect(receipt.fileCreated).toBe(true)
  expect(result.workspace).toEqual(await captureExpectedWorkspaceSnapshot(join(directory, 'workspace.expected')))
  const stableIdentity = (log: string): string => log.split(receipt.id).join('{{schedule:1}}').split(receipt.occurrenceAt).join('{{occurrenceAt}}')
  const actual = stableIdentity(normalizeWebSessionVolatiles(result.log, result.cwd))
  const context = fixtureContext(result.log)
  if (mode === 'refresh') {
    const prepared = prepareSessionSnapshotFixtureForComparison(actual)
    const fresh = scrubSessionSnapshot(stabilizeRefreshLog(prepared, expected ?? prepared, [], context))
      .split('office-automation-task').join('{{session:1}}').split(result.home).join('{{harnessHome}}')
    const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds([fresh], [expected ?? fresh]))[0]
    if (stable === undefined) throw new Error('Automation Session normalization is empty')
    expected = tokenizeSessionFixtureCwd(stable)
    await writeFile(join(directory, `session.v${sessionHeaderVersion(result.log)}.jsonl`), expected)
  }
  if (expected === undefined) throw new Error('Automation Session fixture is missing')
  const normalize = (log: string): string | undefined => normalizeSessionSnapshots(
    [stableIdentity(normalizeWebSessionVolatiles(log))], fixtureContext(log),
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
