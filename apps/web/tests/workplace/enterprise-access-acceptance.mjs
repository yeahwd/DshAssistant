/** Exercise reviewed private provisioning and the Office client's model connection on the running profile. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomBytes,randomUUID } from 'node:crypto'
import { officeSignIn } from '../../../desktop/src/office-login.ts'

export async function verifyEnterprise({
  origin,objects,library,hqreview,
  browser,
  page,
  post,
  nav,
  capture,
  hq,
  east,
  delegate,
  parent,
  child,
  outside,
}) {
  const secret = randomBytes(32).toString('hex'),
    temporary = randomBytes(16).toString('hex'),
    password = randomBytes(24).toString('hex')
  const calls = []
  const upstream = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    calls.push({ ok: req.headers.authorization === 'Bearer ' + secret, model: JSON.parse(Buffer.concat(parts)).model })
    const body=JSON.parse(Buffer.concat(parts))
    if (body.messages[0]?.role==='system') assert.equal(JSON.parse(body.messages[1].content).connected.text,'Inbox checked')
    if (body.messages[0]?.content==='outage') { res.writeHead(429).end(); return }
    if (body.stream) {
      res.writeHead(200,{'content-type':'text/event-stream'}).end('data: {"id":"provider-stream","usage":{"total_tokens":3}}\n\ndata: [DONE]\n\n')
      return
    }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ...(body.messages[0]?.content==='hello'?{}:{id:'provider-qa',usage:{total_tokens:7}}),choices: [{ message: { role: 'assistant', content: 'Office ready' } }] }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const preview = (token, org, cmd) => post('enterprise-preview', token, { org, ...cmd })
  const commit = async (token, org, cmd, fields = {}) => {
    const { review } = await preview(token, org, cmd)
    return post('enterprise-apply', token, { org, ...cmd, review, reason: 'Onboarding acceptance', ...fields })
  }
  const read = (token, org, target) => post('member-access', token, { org, target })
  const eligible = (target, decision) => ({ operation: 'eligibility', target, decision })
  try {
    await page.setViewportSize({ width: 1280, height: 850 })
    await page.emulateMedia({ colorScheme: 'light' })
    await nav(page, '模型与连接器')
    const revision = await page.locator('input[name=modelRevision]').first().inputValue()
    await post('model-config', hq, {
      modelRevision: revision,
      operation: 'save',
      modelId: 'office-check',
      name: 'Office acceptance',
      upstream: 'private-model',
      base: 'http://127.0.0.1:' + upstream.address().port + '/v1',
      apiKey: secret,
      contextWindow: '4000',
      maxTokens: '128',
      published: 'on',
    })
    const policy = await post('policy', hq, { org: 'south' })
    await post('model-policy', hq, {
      org: 'south',
      revision: String(policy.policy.revision),
      modelId: 'office-check',
      operation: 'grant',
    })
    const batch = { operation: 'import', department: '', rows: 'lin\t林岚\nmei\t林岚\nbad id\t坏行\nlin\t重复' }
    const expected = ['new', 'new', 'invalid', 'duplicate']
    assert.deepEqual(
      (await preview(hq, 'south', batch)).rows.map(r => r.result),
      expected,
    )
    const imported = await preview(hq, 'south', batch)
    const submission = { org: 'south', ...batch, review: imported.review, reason: 'Import employees' }
    const receipt = await post('enterprise-apply', hq, submission)
    assert.deepEqual(
      receipt.rows.map(r => r.result),
      expected,
    )
    assert.deepEqual(await post('enterprise-apply', hq, submission), receipt)
    assert.deepEqual(
      (await commit(hq, 'south', batch)).rows.map(r => r.result),
      ['skip', 'skip', 'invalid', 'duplicate'],
    )
    assert.deepEqual(
      (await commit(hq, 'south', { ...batch, rows: 'mei\t梅青' })).rows.map(r => r.result),
      ['update'],
    )
    await commit(hq, 'south', { operation: 'password', target: 'lin' }, { password: temporary })
    await post('login', '', { user: 'lin', key: temporary }, 401)
    const first = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
    await first.goto(origin + '/?lang=zh')
    await first.locator('details summary').click()
    await first.locator('[name=activationUser]').fill('lin')
    await first.locator('[name=temporary]').fill(temporary)
    await first.locator('[name=password]').fill(password)
    await first.locator('form[action="/activate"] button').click()
    await first.getByText('密码已设置，请使用新密码登录。').waitFor()
    await first.close()
    await post('activate', '', { user: 'lin', temporary, password }, 401)
    const employee = await officeSignIn(origin, 'lin', password)
    assert.equal(typeof employee, 'object')
    const connection = await employee.modelAccess()
    const headers = { authorization: 'Bearer ' + connection.token }
    const catalog = async () => (await (await fetch(origin + '/v1/models', { headers })).json()).data
    const chat = () =>
      fetch(origin + '/v1/chat/completions', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'office-check', messages: [{ role: 'user', content: 'hello' }] }),
      })
    assert.equal(
      (await read(hq, 'south', 'lin')).models.find(m => m.id === 'office-check').reason,
      'missingEligibility',
    )
    assert.equal(
      (await catalog()).some(m => m.id === 'office-check'),
      false,
    )
    assert.equal((await chat()).status, 403)
    await nav(page, '权限与开通')
    await page.locator('select[name=target]').first().selectOption('lin')
    await page.getByRole('button', { name: '查看成员详情', exact: true }).click()
    await page.getByText('员工尚未开通使用资格', { exact: true }).first().waitFor()
    await capture(page, 'enterprise-member-before')
    await page.getByRole('button', { name: '开通使用资格', exact: true }).click()
    await page.getByText('员工尚未开通使用资格 → 可以使用', { exact: true }).waitFor()
    await page.locator('[name=reason]').fill('总部新人开通')
    await capture(page, 'enterprise-review')
    await page.getByRole('button', { name: '确认提交', exact: true }).click()
    await page.getByText(/审计编号/).waitFor()
    const checked = await read(hq, 'south', 'lin')
    assert.equal(checked.models.find(m => m.id === 'office-check').reason, 'available')
    assert.ok(checked.member.firstLogin)
    assert.ok((await catalog()).some(m => m.id === 'office-check'))
    assert.equal(JSON.stringify([checked, await catalog()]).includes(secret), false)
    assert.equal((await (await chat()).json()).choices[0].message.content, 'Office ready')
    const org='south', member=(await post('login','',{user:'lin',key:password})).session
    const state=()=>post('group-directory',hq,{org})
    const change=async(token,fields)=>post('group-change',token,{org,revision:String((await state()).revision),...fields})
    await change(hq,{action:'department',name:'采购试点'})
    const department=(await state()).departments.find(row=>row.name==='采购试点').id
    await change(hq,{action:'assign',department,user:'lin'})
    const localPolicy=await post('policy',hq,{org})
    await post('set-policy',hq,{org,revision:String(localPolicy.policy.revision),models:'workplace office-check',connectors:'mail',maxActiveJobs:'',retentionDays:''})
    const document=randomUUID(),release=randomUUID()
    assert.equal((await fetch(objects+'/objects/'+document,{method:'PUT',headers:{authorization:'Bearer '+hq,'content-type':'application/octet-stream'},body:'Reviewed source material'})).status,200)
    await library('share',hq,{id:document,name:'review.md'})
    await change(hq,{action:'submit',requestId:release,department,version:'1',owner:'lee',document,title:'HQ assistant',model:'office-check',connector:'mail',connectorAction:'read'})
    await change(hqreview,{action:'approve',id:release})
    assert.equal((await post('assistant-listings',member)).find(row=>row.id===release).reason,'source')
    await post('assistant-run',member,{id:release,query:'Question'},403)
    await library('permission',hq,{owner:'lee',scope:document,user:'lin',role:'viewer'})
    await library('accept',member,{invite:(await library('index',member)).invites[0].invite})
    const requestId=randomUUID()
    for (let i=0;i<2;i++) assert.equal((await post('assistant-run',member,{id:release,query:'Question',requestId})).answer,'Office ready')
    const invoke=(content,stream=false)=>fetch(origin+'/v1/chat/completions',{method:'POST',headers:{...headers,'content-type':'application/json','x-workplace-request':requestId},
      body:JSON.stringify({model:'office-check',messages:[{role:'user',content}],stream})})
    assert.equal((await invoke('outage')).status,429)
    assert.match(await (await invoke('stream',true)).text(),/provider-stream/)
    await nav(page,'用量与预算')
    await page.getByRole('heading',{name:'模型调用明细'}).waitFor()
    await capture(page,'phase-usage')
    const statement=await post('usage-statement',hq,{org})
    const inferenceAttempts=statement.models.filter(row=>row.request===requestId)
    assert.equal(inferenceAttempts.length,4)
    assert.equal(new Set(inferenceAttempts.map(row=>row.id)).size,4)
    assert.equal(inferenceAttempts.filter(row=>row.duplicate).length,1)
    assert.ok(inferenceAttempts.some(row=>row.state==='failed' && row.tokens===null))
    assert.ok(inferenceAttempts.some(row=>row.state==='completed' && row.tokens===3))
    assert.equal(statement.totals.find(row=>row.assistant===release).tokens,7)
    assert.ok(statement.models.some(row=>row.tokens===null && row.state==='completed'))
    assert.equal(JSON.stringify(statement).includes('Reviewed source material'),false)
    assert.equal(JSON.stringify(statement).includes(secret),false)
    assert.equal((await post('usage-statement',east,{org:'north'})).models.some(row=>row.org==='south'),false)
    await change(hq,{action:'withdraw',id:release})
    await post('assistant-run',member,{id:release,query:'Question'},403)
    const completedCalls=calls.length
    await nav(page,'权限与开通')
    await commit(hq, 'south', eligible('lin', 'revoke'))
    assert.equal((await chat()).status, 403)
    assert.ok(!(await catalog()).some(m => m.id === 'office-check'))
    assert.ok(calls.every(row=>row.ok && row.model==='private-model'))
    assert.equal(calls.length,completedCalls)
    assert.ok((await read(hq, 'south', 'lin')).member.firstCall)
    const eastBatch = { operation: 'import', department: child, rows: 'zhou\t周衡\nother\t周衡' }
    await commit(east, 'north', eastBatch)
    await commit(east, 'north', { operation: 'import', department: outside, rows: 'remote\t同名' })
    const delegateCmd = {
      operation: 'delegate',
      target: 'sam',
      duty: 'entitle',
      department: parent,
      descendants: 'on',
      expires: new Date(Date.now() + 60000).toISOString(),
    }
    await commit(east, 'north', delegateCmd)
    await read(delegate, 'north', 'zhou')
    await post('member-access', delegate, { org: 'north', target: 'remote' }, 403)
    await post('enterprise-preview', delegate, { org: 'north', ...eligible('remote', 'grant') }, 403)
    await post('enterprise-preview', delegate, { org: 'north', operation: 'limit', seats: '99' }, 403)
    await post('member-access', delegate, { org: 'south', target: 'lin' }, 403)
    const used = (await preview(east, 'north', eligible('zhou', 'grant'))).used
    await commit(east, 'north', { operation: 'limit', seats: String(used + 1) })
    const candidates = ['zhou', 'other']
    const attempts = await Promise.all(
      candidates.map(async target => {
        const cmd = eligible(target, 'grant')
        return { ...cmd, org: 'north', review: (await preview(delegate, 'north', cmd)).review, reason: 'Final seat' }
      }),
    )
    const statuses = await Promise.all(
      attempts.map(body =>
        fetch(origin + '/api/enterprise-apply', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + delegate },
          body: new URLSearchParams(body),
        }).then(r => r.status),
      ),
    )
    assert.deepEqual(statuses.toSorted(), [200, 409])
    const winner = candidates[statuses.indexOf(200)]
    assert.equal(
      (await read(delegate, 'north', winner)).models.find(m => m.id === 'office-check').reason,
      'groupDenied',
    )
    const eastTemporary = randomBytes(16).toString('hex'),
      eastPassword = randomBytes(16).toString('hex')
    await commit(east, 'north', { operation: 'password', target: winner }, { password: eastTemporary })
    await post('activate', '', { user: winner, temporary: eastTemporary, password: eastPassword })
    const eastEmployee = await officeSignIn(origin, winner, eastPassword)
    const eastGrant = await eastEmployee.modelAccess()
    const eastHeaders = { authorization: 'Bearer ' + eastGrant.token }
    assert.ok(
      !(await (await fetch(origin + '/v1/models', { headers: eastHeaders })).json()).data.some(
        row => row.id === 'office-check',
      ),
    )
    assert.equal(
      (
        await fetch(origin + '/v1/chat/completions', {
          method: 'POST',
          headers: { ...eastHeaders, 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'office-check', messages: [{ role: 'user', content: 'hello' }] }),
        })
      ).status,
      403,
    )
    assert.equal(calls.length,completedCalls)
    await eastEmployee.logout()
    const eastPolicy = await post('policy', east, { org: 'north' })
    await post(
      'model-policy',
      east,
      { org: 'north', revision: String(eastPolicy.policy.revision), operation: 'grant', modelId: 'office-check' },
      403,
    )
    const narrowed = await post('set-policy', east, {
      org: 'north',
      revision: String(eastPolicy.policy.revision),
      models: 'workplace office-check',
      connectors: '',
      maxActiveJobs: '',
      retentionDays: '',
    })
    assert.ok(!narrowed.effective.models.includes('workplace office-check'))
    assert.equal((await read(hq, 'north', winner)).models.find(row => row.id === 'office-check').reason, 'groupDenied')
    await commit(east, 'north', { ...delegateCmd, operation: 'undelegate' })
    await post('member-access', delegate, { org: 'north', target: winner }, 403)
    const log = await post('audit-download', hq, { org: 'south' })
    assert.ok(log.access.some(row => row.target === 'lin' && row.reason === '总部新人开通'))
    assert.ok(!JSON.stringify(log).includes(temporary) && !JSON.stringify(log).includes(secret))
    await commit(hq, 'south', { operation: 'revoke', target: 'lin' })
    assert.equal(await employee.active(), false)
    assert.equal((await chat()).status, 403)
    assert.equal((await preview(hq, 'south', batch)).rows[0].result, 'inactive')
    await commit(hq, 'south', { operation: 'restore', target: 'lin' })
    assert.equal((await read(hq, 'south', 'lin')).member.entitled, false)
    const mobile = await page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await capture(page, 'enterprise-access-mobile')
    await page.setViewportSize(mobile)
    return { winner, password }
  } finally {
    await new Promise(resolve => {
      upstream.close(resolve)
      upstream.closeAllConnections()
    })
  }
}
