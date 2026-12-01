/** Authenticated team editor. A tab keeps unsubmitted changes against their actual base. */
const by = (id) => document.getElementById(id)
const { t, pollMs } = JSON.parse(by('copy').textContent)
const ns = 'workplace.library.',
  session = ns + 'login',
  draftKey = ns + 'draft'
const read = (key) => JSON.parse(sessionStorage.getItem(key) || 'null')
const save = (key, v) => sessionStorage.setItem(key, JSON.stringify(v))
let login = read(session),
  doc,
  selected,
  shown = '',
  listed = '',
  pending = 0,
  tail = Promise.resolve()
const draft = () => {
  const d = read(draftKey)
  return d && d.id === selected?.id && d.owner === selected?.owner && d.user === login?.user ? d : null
}
const draftsKey = (s) => ns + 'draft.' + JSON.stringify([login?.user, s.owner, s.id])
// Each opened file retains its own unsent text until publication, explicit discard or revocation.
function remember() {
  if (selected) {
    const d = draft()
    if (d) save(draftsKey(selected), d)
    else sessionStorage.removeItem(draftsKey(selected))
  }
}
function removeDraft() {
  sessionStorage.removeItem(draftKey)
  if (selected) sessionStorage.removeItem(draftsKey(selected))
}
function notice(msg) {
  by('notice').textContent = t[msg] ?? msg
}
function resetSelection() {
  by('range').open = false
  by('rangeSource').value = by('replacement').value = ''
  delete by('rangeSource').dataset.base
  delete by('submitRange').dataset.retry
}
function clearDoc(wipe) {
  resetSelection()
  if (wipe) removeDraft()
  else remember()
  doc = selected = undefined
  shown = ''
  by('document').hidden = true
  for (const name of ['name', 'rights', 'accepted', 'versions', 'comments', 'proposals', 'members'])
    by(name).replaceChildren()
  by('text').value = ''
  by('comment').reset()
  delete by('comment').dataset.retry
  by('grant').reset()
}
function leave() {
  clearDoc(true)
  for (const key of Object.keys(sessionStorage)) if (key.startsWith(ns)) sessionStorage.removeItem(key)
  login = null
  listed = ''
  by('files').replaceChildren()
  by('invites').replaceChildren()
  by('home').hidden = true
  by('login').hidden = false
}
async function request(path, method = 'GET', value, bytes = false) {
  const r = await fetch(path, {
    method,
    headers: {
      ...(login ? { authorization: 'Bearer ' + login.token } : {}),
      ...(value === undefined ? {} : { 'content-type': bytes ? 'application/octet-stream' : 'application/json' }),
    },
    body: value === undefined ? undefined : bytes ? value : JSON.stringify(value),
  })
  if (!r.ok) {
    const x = await r.json().catch(() => ({}))
    throw Object.assign(new Error(x.error), { status: r.status })
  }
  return r.json()
}
const api = (route, obj) => request('/library/' + route, obj === undefined ? 'GET' : 'POST', obj)
function fail(e) {
  if (e.status === 401) {
    leave()
    notice('denied')
  } else if (e.message === 'overlap') {
    notice('conflict')
    by('rebase').hidden = false
  } else if (e.message === 'unsupported-format') notice('unsupported')
  else if (e.status === 403 || e.status === 404) notice('denied')
  else if (e.status === 413 || e.status === 400) notice('invalid')
  else notice(e instanceof TypeError ? 'offline' : 'failed')
}
const node = (tag, text) => {
  const n = document.createElement(tag)
  n.textContent = text
  return n
}
const btn = (text, fn) => {
  const b = node('button', text)
  b.type = 'button'
  b.onclick = () => run(fn)
  return b
}
function run(fn) {
  pending++
  tail = tail.then(async () => {
    try {
      await fn()
      await refresh()
    } catch (e) {
      if (login && e.message === 'overlap') {
        try {
          await refresh()
          fail(e)
        } catch (refreshError) {
          fail(refreshError)
        }
      } else {
        fail(e)
        if (login && (e.status === 403 || e.status === 404)) await refresh().catch(fail)
      }
    } finally {
      pending--
    }
  })
  return tail
}
function showIndex(v) {
  const key = JSON.stringify(v)
  if (listed === key) return
  listed = key
  by('files').replaceChildren()
  by('invites').replaceChildren()
  for (const it of v.items) {
    const li = node('li', '')
    li.append(
      btn(it.name, async () => {
        clearDoc(false)
        selected = { id: it.id, owner: it.owner }
        sessionStorage.removeItem(draftKey)
        const d = read(draftsKey(selected))
        if (d) save(draftKey, d)
        shown = ''
        await load()
        notice('')
      }),
    )
    by('files').append(li)
  }
  if (!v.items.length) by('files').append(node('li', t.empty))
  for (const g of v.invites) {
    const li = node('li', g.owner + ' · ' + t[g.role] + ' · ' + (g.scope === 'library' ? t.library : t.document) + ' ')
    li.append(btn(t.join, () => api('accept', { invite: g.invite })))
    by('invites').append(li)
  }
}
function show(d) {
  doc = d
  const key = JSON.stringify(d)
  if (shown === key) return
  shown = key
  const last = d.versions.at(-1),
    v = d.versions.length - 1
  by('document').hidden = false
  by('name').textContent = d.name
  by('rights').textContent = t[d.role] + ' · ' + t.version + ' ' + v
  by('accepted').textContent = last.text
  by('editing').hidden = by('comment').hidden = d.role === 'viewer'
  by('range').hidden = d.role === 'viewer' || !/\.(md|markdown)$/iu.test(d.name)
  if (by('range').hidden) resetSelection()
  by('sharing').hidden = d.role !== 'owner'
  if (d.role === 'viewer') removeDraft()
  const local = draft()
  by('text').value = d.role === 'viewer' ? '' : (local?.text ?? last.text)
  by('rebase').hidden = !local || local.base === v
  by('comments').replaceChildren(
    ...d.comments.map((c) => node('li', c.by + ' · ' + t.version + ' ' + c.base + ' · ' + c.text)),
  )
  by('versions').replaceChildren(
    ...d.versions.map((x, i) => {
      const det = node('details', '')
      det.append(node('summary', t.version + ' ' + i + ' · ' + x.by), node('pre', x.text))
      return det
    }),
  )
  by('members').replaceChildren(
    ...d.grants.map((g) =>
      node(
        'li',
        g.user +
          ' · ' +
          (g.scope === 'library' ? t.library : t.document) +
          ' · ' +
          t[g.role] +
          ' · ' +
          t[g.state === 'denied' ? 'revoked' : g.state],
      ),
    ),
  )
  by('proposals').replaceChildren(
    ...d.suggestions.map((s) => {
      const row = node('div', '')
      row.append(node('p', s.by + ' · ' + t.version + ' ' + s.base + ' · ' + t[s.state]), node('pre', s.text))
      if (s.state === 'pending' && d.role === 'owner')
        for (const yes of [true, false])
          row.append(
            btn(t[yes ? 'accept' : 'reject'], () =>
              api('edit', { ...selected, op: crypto.randomUUID(), kind: 'review', suggestion: s.id, accept: yes }),
            ),
          )
      return row
    }),
  )
}
async function load() {
  if (!selected) return
  try {
    show(await api('document?' + new URLSearchParams(selected)))
  } catch (e) {
    if (e.status === 404 || e.status === 403) clearDoc(true)
    throw e
  }
}
async function refresh() {
  if (!login) return
  const index = await api('index')
  by('home').hidden = false
  by('login').hidden = true
  showIndex(index)
  await load()
}
by('login').onsubmit = (e) => {
  e.preventDefault()
  run(async () => {
    const f = e.target
    const user = f.elements.user.value
    try {
      const r = await api('login', { user, key: f.elements.key.value })
      login = { user, token: r.token }
      save(session, login)
      notice('')
    } finally {
      f.elements.key.value = ''
    }
  })
}
by('logout').onclick = () =>
  run(async () => {
    await api('logout', {})
    leave()
    notice('')
  })
by('refresh').onclick = () => run(async () => {})
by('upload').onsubmit = (e) => {
  e.preventDefault()
  run(async () => {
    const f = e.target.elements,
      file = f.file.files[0],
      name = file?.name ?? f.name.value,
      id = f.id.value || crypto.randomUUID()
    if (!/\.(md|markdown|txt)$/iu.test(name)) {
      notice('unsupported')
      return
    }
    if (file) {
      f.id.value = id
      await request('/objects/' + id, 'PUT', file, true)
    }
    await api('share', { id, name })
    clearDoc(false)
    sessionStorage.removeItem(draftKey)
    selected = { owner: login.user, id }
    e.target.reset()
    notice('saved')
  })
}
by('text').oninput = () => {
  if (!doc || doc.role === 'viewer') return
  const local = draft(),
    base = local?.base ?? doc.versions.length - 1
  const raw = by('text').value
  const text = doc.versions[base].text.includes('\r\n') ? raw.replaceAll('\n', '\r\n') : raw
  save(draftKey, { ...selected, user: login.user, base, text, op: crypto.randomUUID() })
  remember()
  notice('draftSaved')
}
by('range').ontoggle = () => {
  if (!by('range').open || !doc) return
  const source = by('rangeSource')
  if (source.dataset.base !== undefined && by('replacement').value) return
  const base = doc.versions.length - 1
  source.dataset.base = String(base)
  source.value = doc.versions[base].text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
}
by('submitRange').onclick = () => {
  const source = by('rangeSource')
  const start = source.selectionStart, end = source.selectionEnd
  if (!selected || source.dataset.base === undefined || start === end) { notice('selectSource'); return }
  const intent = { ...selected, kind: 'suggest-selection', base: Number(source.dataset.base), start, end,
    expected: source.value.slice(start, end), text: by('replacement').value }
  const button = by('submitRange')
  const previous = JSON.parse(button.dataset.retry || 'null')
  const op = previous?.intent === JSON.stringify(intent) ? previous.op : crypto.randomUUID()
  button.dataset.retry = JSON.stringify({ intent: JSON.stringify(intent), op })
  run(async () => {
    await api('edit', { ...intent, op })
    resetSelection()
    notice('saved')
  })
}
for (const kind of ['publish', 'suggest'])
  by(kind).onclick = () =>
    run(async () => {
      const d = draft()
      if (!d) return
      await api('edit', { ...selected, base: d.base, text: d.text, op: d.op, kind })
      if (draft()?.op === d.op) removeDraft()
      shown = ''
      notice('saved')
    })
by('discard').onclick = () => {
  removeDraft()
  shown = ''
  if (doc) show(doc)
  notice('')
}
by('rebase').onclick = () => {
  const d = draft()
  if (!d || !doc) return
  save(draftKey, { ...d, base: doc.versions.length - 1, op: crypto.randomUUID() })
  remember()
  shown = ''
  show(doc)
  notice('draftSaved')
}
by('comment').onsubmit = (e) => {
  e.preventDefault()
  run(async () => {
    const f = e.target
    const text = f.elements.text.value
    const previous = JSON.parse(f.dataset.retry || 'null')
    const change = previous && previous.text === text ? previous : {
      ...selected, kind: 'comment', op: crypto.randomUUID(), base: doc.versions.length - 1, text,
    }
    f.dataset.retry = JSON.stringify(change)
    await api('edit', change)
    delete f.dataset.retry
    if (f.elements.text.value === text) f.reset()
    notice('saved')
  })
}
by('grant').onsubmit = (e) => {
  e.preventDefault()
  const revoke = e.submitter?.name === 'revoke'
  run(async () => {
    const f = e.target.elements
    await api('permission', {
      owner: selected.owner,
      scope: f.scope.value === 'library' ? 'library' : selected.id,
      user: f.user.value,
      role: revoke ? null : f.role.value,
    })
    notice('saved')
  })
}
if (login) {
  const d = read(draftKey)
  if (d && login.user === d.user) selected = { id: d.id, owner: d.owner }
  await run(async () => {})
}
window.addEventListener('online', () => run(async () => {}))
window.addEventListener('offline', () => notice('offline'))
setInterval(() => {
  if (!pending && login && navigator.onLine && !document.hidden) void run(async () => {})
}, pollMs)
