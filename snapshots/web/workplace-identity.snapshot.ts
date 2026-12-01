/** Keyless organization roster tool replay in a host-bound agent Session. */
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

const dir = fileURLToPath(new URL('./workplace-identity/', import.meta.url))
const mode = webSnapshotMode()
it.skipIf(mode === 'record' || process.platform === 'win32')('workplace account: task-bound organization roster', async () => {
  const fixture = existsSync(join(dir, 'session.v4.jsonl')) ? await selectedSessionFixture(join(dir, 'session.jsonl')) : undefined
  if (!fixture && mode !== 'refresh') throw new Error('Missing workplace Session')
  let expected = fixture ? await readFile(fixture, 'utf8') : undefined
  const prompt = expected ? fixtureUserPrompts(expected)[0]! : 'Read my organization roster.'
  const runner = fileURLToPath(new URL('../../apps/web/tests/workplace/session.mjs', import.meta.url))
  const { stdout } = await execa(process.execPath, [runner, fixture ?? '', prompt])
  const { log, cwd, home, files } = JSON.parse(stdout) as { log: string; cwd: string; home: string; files: string[] }
  expect(files).toEqual([])
  const actual = normalizeWebSessionVolatiles(log, cwd)
  const context = fixtureContext(log)
  if (mode === 'refresh') {
    const prepared = prepareSessionSnapshotFixtureForComparison(actual)
    const fresh = scrubSessionSnapshot(stabilizeRefreshLog(prepared, expected ?? prepared, [], context))
      .split('workplace-task').join('{{session:1}}').split(home).join('{{harnessHome}}')
    const stable = redactSessionSnapshotIds(stabilizeFixtureMessageIds([fresh], [expected ?? fresh]))[0]!
    expected = tokenizeSessionFixtureCwd(stable)
    await writeFile(join(dir, `session.v${sessionHeaderVersion(log)}.jsonl`), expected)
  }
  if (expected === undefined) throw new Error('Missing workplace Session')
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
