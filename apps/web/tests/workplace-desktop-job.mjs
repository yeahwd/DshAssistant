/** Submit over the authenticated API from a dedicated native Desktop instance, then quit it. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'

export async function submitAndQuit(executablePath, root, url, token, input) {
  const userData = join(root, 'desktop-browser')
  const app = await electron.launch({
    executablePath,
    args: ['--user-data-dir=' + userData],
    env: {
      ...process.env,
      DSH_HOME: join(root, 'desktop-home'),
      DSH_DESKTOP_USER_DATA_DIR: userData,
      DSH_TELEMETRY_DISABLED: '1',
    },
    timeout: 30000,
  })
  const processHandle = app.process()
  try {
    await app.firstWindow({ timeout: 25000 })
    const result = await app.evaluate(
      async (_electron, job) => {
        const r = await fetch(job.url, {
          method: 'PUT',
          headers: { authorization: 'Bearer ' + job.token, 'content-type': 'application/json' },
          body: JSON.stringify(job.input),
        })
        return { status: r.status, job: await r.json() }
      },
      { url, token, input },
    )
    assert.equal(result.status, 200)
    assert.equal(result.job.state, 'queued')
  } finally {
    await app.close()
  }
  assert.ok(processHandle.exitCode !== null || processHandle.signalCode !== null)
}
