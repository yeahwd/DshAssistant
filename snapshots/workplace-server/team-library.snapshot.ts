/** Keyless team document suggestion replay in a host-bound agent Session. */
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect, it } from 'vitest'
import {
  fixtureContext, formatSystemPromptSnapshot, formatToolSchemasSnapshot, normalizeSessionSnapshots,
  normalizedSystemPrompts, normalizedToolSchemas, redactSessionSnapshotIds, scrubSessionSnapshot,
  sessionHeaderVersion, stabilizeFixtureMessageIds, stabilizeRefreshLog, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'
import { prepareSessionSnapshotFixtureForComparison } from '@deepseek-ai/dsh-llm-replay'
import { fixtureUserPrompts, normalizeWebSessionVolatiles, selectedSessionFixture, webSnapshotMode } from '../../apps/web/tests/scaffold.ts'

const mode = webSnapshotMode()
it.skipIf(mode === 'record' || process.platform === 'win32').each([
  ['team-library', 'an Agent suggestion awaits review', 'Propose the revised paragraph for owner review.'],
  ['metering', 'a bound account reconciles two model calls in one turn', 'List my workplace members.'],
  ['department-assistant', 'a published department assistant reads the approved source', 'Read the approved procurement source.'],
  ['governance', 'an existing organization policy denies a connector tool', 'Read the test inbox once.'],
])('%s: %s', async (scenario, _title, initialPrompt) => {
  const dir = fileURLToPath(new URL('./' + scenario + '/', import.meta.url))
  const fixture = existsSync(join(dir, 'session.v4.jsonl')) ? await selectedSessionFixture(join(dir, 'session.jsonl')) : undefined
  if (!fixture && mode !== 'refresh') throw new Error('Missing team library Session')
  let expected = fixture ? await readFile(fixture, 'utf8') : undefined
  const prompt = expected ? fixtureUserPrompts(expected)[0]! : initialPrompt!
  const runner = fileURLToPath(new URL('../../apps/web/tests/workplace/collaboration-session.mjs', import.meta.url))
  const { stdout } = await execa(process.execPath, [runner, mode === 'refresh' ? '' : fixture ?? '', prompt, scenario!])
  const { log, cwd, home, files } = JSON.parse(stdout) as { log: string; cwd: string; home: string; files: string[] }
  expect(files).toEqual([])
  const actual = normalizeWebSessionVolatiles(log, cwd)
  const context = fixtureContext(log)
  if (mode === 'refresh') {
    const prepared = prepareSessionSnapshotFixtureForComparison(actual)
    const fresh = scrubSessionSnapshot(stabilizeRefreshLog(prepared, expected ?? prepared, [], context))
      .split('team-review-session').join('{{session:1}}').split(home).join('{{harnessHome}}')
    const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds([fresh], [expected ?? fresh]))[0]!
    expected = tokenizeSessionFixtureCwd(stable)
    await writeFile(join(dir, `session.v${sessionHeaderVersion(log)}.jsonl`), expected)
  }
  if (expected === undefined) throw new Error('Missing team library Session')
  const normalize = (raw: string) => normalizeSessionSnapshots([normalizeWebSessionVolatiles(raw)], fixtureContext(raw))[0]?.split(home).join('{{harnessHome}}')
  expect(normalize(log)).toBe(normalize(expected))
  const system = normalizedSystemPrompts(actual, context), schemas = normalizedToolSchemas(actual, context)
  for (const [name, content] of Object.entries({
    'system-prompt.expected.md': formatSystemPromptSnapshot(system[0]!, system.slice(1)),
    'tool-schemas.expected.json': formatToolSchemasSnapshot(schemas[0]!, schemas.slice(1)),
  })) {
    const path = join(dir, name)
    if (mode === 'refresh') await writeFile(path, content)
    expect(content).toBe(await readFile(path, 'utf8'))
  }
}, 120_000)
