/** Browser replica. The account access key is used once during device registration. */
const { t, pollMs } = JSON.parse(document.querySelector('#copy').textContent)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sync-shell.mjs', { type: 'module' }).catch(() => {
    document.getElementById('shell-status').textContent = t.noOfflinePage
  })
}
const el = (id) => document.getElementById(id)
const store = 'workplace.sync.v1'
const read = () => JSON.parse(localStorage.getItem(store) || 'null')
const persist = (state) => {
  const json = JSON.stringify(state)
  if (localStorage.getItem(store) !== json) localStorage.setItem(store, json)
}
const lock = (fn) => navigator.locks.request(store, fn)
const status = (key) => {
  el('status').textContent = t[key]
}
let selection,
  refreshing = false,
  viewedResult
const editor = el('editor'),
  field = (name) => editor.elements.namedItem(name)
function node(tag, text) {
  const n = document.createElement(tag)
  n.textContent = text
  return n
}
function button(label, fn) {
  const b = node('button', label)
  b.type = 'button'
  b.onclick = fn
  return b
}
async function api(path, token, method = 'GET', value) {
  const r = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: value === undefined ? undefined : JSON.stringify(value),
  })
  if (!r.ok) {
    const e = new Error((await r.json()).error)
    e.status = r.status
    throw e
  }
  return r.headers.get('content-type')?.startsWith('text/plain') ? r.text() : r.json()
}
function reset() {
  localStorage.removeItem(store)
  selection = undefined
  viewedResult = undefined
  editor.reset()
  editor.hidden = true
  el('output').textContent = ''
  el('transcript').textContent = ''
  render(null)
  status('denied')
}
function failure(err) {
  if (err.status === 401 || err.status === 403) {
    reset()
    return
  }
  status(!navigator.onLine || err instanceof TypeError ? 'offline' : err.status === 400 ? 'invalid' : 'error')
}
function fields() {
  const kind = field('kind').value
  el('local-file').hidden = kind === 'plan'
  el('conversation').hidden = kind !== 'session'
  el('timing').hidden = kind !== 'plan'
  field('at').required = kind === 'plan'
  el('content-label').textContent = kind === 'session' ? t.messages : t.content
  field('content').required = kind !== 'session' || !selection?.messages.length
}
function openEditor(id, rev, value) {
  editor.reset()
  el('import-state').textContent = ''
  editor.hidden = false
  selection = { id, base: rev, messages: value?.messages ?? [] }
  field('kind').value = value?.kind ?? 'session'
  field('kind').disabled = Boolean(value)
  field('title').value = value?.title ?? ''
  field('content').value = value?.text ?? value?.instructions ?? ''
  el('transcript').textContent = selection.messages.map((m) => t[m.role] + ' · ' + m.text).join('\n')
  if (value?.kind === 'plan') {
    const at = new Date(value.at)
    field('at').value = new Date(+at - at.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
    field('every').value = value.everySeconds ?? 0
  }
  el('remove').hidden = !value
  fields()
  field('title').focus()
}
let lastRender
function render(s) {
  const snapshot = JSON.stringify(s)
  if (lastRender === snapshot) return
  lastRender = snapshot
  el('login').hidden = Boolean(s)
  el('home').hidden = !s
  for (const id of ['items', 'runs', 'devices', 'conflicts']) el(id).replaceChildren()
  if (!s) return
  const items = { ...s.entries }
  for (const edit of Object.values(s.outbox))
    items[edit.id] = { id: edit.id, rev: edit.base, value: edit.value, pending: true }
  for (const e of Object.values(items)) {
    if (e.value.kind === 'deleted') continue
    const row = node('li', '')
    row.append(
      button(e.value.title, () => openEditor(e.id, e.rev, e.value)),
      node('span', t[e.value.kind] + (e.pending ? ' · ' + t.unsent : '')),
    )
    el('items').append(row)
  }
  if (!el('items').children.length) el('items').append(node('li', t.empty))
  for (const edit of Object.values(s.outbox)) {
    if (!edit.blocked) continue
    const row = node('article', ''),
      remote = s.entries[edit.id]
    const describe = (v) =>
      v?.kind === 'deleted' || !v
        ? t.deletion
        : [v.title, v.instructions ?? v.text ?? v.messages?.map((m) => m.text).join('\n'), v.at]
            .filter(Boolean)
            .join('\n')
    row.append(
      node('p', edit.blocked === 'conflict' ? t.conflict : t.invalid),
      node('pre', t.latest + '\n' + describe(remote?.value)),
      node('pre', t.draft + '\n' + describe(edit.value)),
      button(t.keep, () => resolveEdit(edit, true)),
      button(t.discard, () => resolveEdit(edit, false)),
    )
    el('conflicts').append(row)
  }
  for (const r of Object.values(s.runs).sort((a, b) => b.at - a.at)) {
    const row = node('li', r.title + ' · ' + t.cloud + ' · ' + (r.state === 'denied' ? t.revoked : t[r.state]))
    if (r.href) {
      const a = node('a', t.result)
      a.href = '#result/' + r.id
      row.append(a)
    }
    el('runs').append(row)
  }
  for (const d of s.devices) {
    const row = node('li', d.name + ' ')
    row.append(button(t.revoke, () => revoke(d.id)))
    el('devices').append(row)
  }
}
async function resolveEdit(edit, keep) {
  await lock(() => {
    const s = read()
    if (s?.outbox[edit.id]?.op !== edit.op) return
    if (keep)
      s.outbox[edit.id] = { ...edit, op: crypto.randomUUID(), base: s.entries[edit.id]?.rev ?? 0, blocked: null }
    else delete s.outbox[edit.id]
    persist(s)
    render(s)
  })
  await sync()
}
async function revoke(id) {
  try {
    await lock(async () => {
      const s = read()
      if (!s) return
      await api('/devices/' + id, s.token, 'DELETE')
      if (s.id === id) reset()
    })
    await sync()
  } catch (err) {
    failure(err)
  }
}
async function result() {
  const s = read(),
    id = location.hash.slice(8),
    r = s?.runs[id]
  if (!location.hash.startsWith('#result/') || !r?.href) {
    viewedResult = undefined
    el('output').textContent = ''
    return
  }
  try {
    const report = await api('/results/' + encodeURIComponent(id), s.token)
    if (read()?.id === s.id && location.hash === '#result/' + id) {
      viewedResult = id
      el('output').textContent = report
    }
  } catch (err) {
    failure(err)
  }
}
async function sync() {
  if (refreshing) return
  refreshing = true
  try {
    await lock(async () => {
      const s = read()
      if (!s) return
      if (!navigator.onLine) {
        render(s)
        status('offline')
        return
      }
      for (const change of Object.values(s.outbox)) {
        if (change.blocked) continue
        const { blocked, ...wire } = change
        try {
          await api('/edits', s.token, 'POST', wire)
          delete s.outbox[wire.id]
        } catch (err) {
          if (err.status === 409) change.blocked = 'conflict'
          else if (err.status === 400) change.blocked = 'invalid'
          else throw err
        }
      }
      let delta
      try {
        delta = await api('/changes?after=' + s.cursor, s.token)
      } catch (err) {
        if (err.message !== 'reset-cursor') throw err
        s.entries = {}
        s.runs = {}
        delta = await api('/changes?after=0', s.token)
      }
      for (const x of delta.entries) s.entries[x.id] = x
      for (const r of delta.runs) s.runs[r.id] = r
      s.cursor = delta.cursor
      s.devices = delta.devices
      persist(s)
      render(s)
      status(
        Object.values(s.outbox).some((x) => x.blocked === 'conflict')
          ? 'needsReview'
          : Object.keys(s.outbox).length
            ? 'invalid'
            : 'online',
      )
    })
    if (location.hash && !viewedResult) await result()
  } catch (err) {
    failure(err)
  } finally {
    refreshing = false
  }
}
async function save(value) {
  const current = selection
  try {
    await lock(() => {
      const s = read()
      if (!s || !current) return
      s.outbox[current.id] = { id: current.id, base: current.base, op: crypto.randomUUID(), value, blocked: null }
      persist(s)
      render(s)
      editor.hidden = true
      selection = undefined
    })
    await sync()
  } catch (err) {
    failure(err)
  }
}
el('login').onsubmit = async (event) => {
  event.preventDefault()
  const form = event.currentTarget,
    submit = form.querySelector('button')
  submit.disabled = true
  try {
    await lock(async () => {
      const d = await api('/devices', null, 'POST', Object.fromEntries(new FormData(form)))
      persist({ ...d, cursor: 0, entries: {}, outbox: {}, runs: {}, devices: [] })
      form.reset()
      render(read())
    })
    await sync()
  } catch (err) {
    failure(err)
  } finally {
    submit.disabled = false
    form.elements.key.value = ''
  }
}
editor.onsubmit = (event) => {
  event.preventDefault()
  const kind = field('kind').value,
    title = field('title').value,
    content = field('content').value
  let value
  if (kind === 'session')
    value = {
      kind,
      title,
      messages: [...selection.messages, ...(content ? [{ role: field('role').value, text: content }] : [])],
    }
  else if (kind === 'expert') value = { kind, title, instructions: content }
  else
    value = {
      kind,
      title,
      text: content,
      at: new Date(field('at').value).toISOString(),
      everySeconds: Number(field('every').value) || null,
    }
  void save(value)
}
field('file').onchange = async (event) => {
  const file = event.target.files[0],
    current = selection,
    kind = field('kind').value
  if (!file || !current) return
  try {
    const raw = await file.text()
    if (current !== selection || editor.hidden || field('kind').value !== kind) return
    if (kind === 'expert') {
      const record = JSON.parse(raw)
      const version = record.versions?.at(-1)
      if (record.deleted !== false || typeof version?.name !== 'string' || typeof version.instructions !== 'string')
        throw new Error()
      field('title').value = version.name
      field('content').value = version.instructions
    } else {
      const [header, ...events] = raw
        .trim()
        .split(/\r?\n/u)
        .map((line) => JSON.parse(line))
      if (header?.type !== 'session') throw new Error()
      const messages = []
      for (const event of events) {
        let role, content
        if (event.type === 'user/message' && event.data?.source?.kind === 'user') {
          role = 'user'
          content = event.data.content
        } else if (event.type === 'assistant/message' && event.data?.message?.role === 'assistant') {
          role = 'assistant'
          content = event.data.message.content
        } else continue
        const text = content
          .filter((block) => block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('\n')
        if (text) messages.push({ role, text })
      }
      if (!messages.length || messages.length > 100 || messages.some((m) => m.text.length > 8192)) throw new Error()
      selection.messages = messages
      el('transcript').textContent = messages.map((m) => t[m.role] + ' · ' + m.text).join('\n')
      fields()
    }
    el('import-state').textContent = t.imported
  } catch (error) {
    if (current === selection) el('import-state').textContent = t.invalidFile
  } finally {
    event.target.value = ''
  }
}
field('kind').onchange = fields
el('remove').onclick = () => save({ kind: 'deleted' })
el('new').onclick = () => openEditor(crypto.randomUUID(), 0)
el('refresh').onclick = sync
el('retry').onclick = sync
window.addEventListener('hashchange', result)
window.addEventListener('online', sync)
window.addEventListener('offline', () => status('offline'))
window.addEventListener('storage', (e) => {
  if (e.key === store) {
    if (!read()) {
      selection = viewedResult = undefined
      editor.reset()
      el('transcript').textContent = ''
      editor.hidden = true
      el('output').textContent = ''
    }
    render(read())
  }
})
render(read())
if (read()) status('opening')
await sync()
setInterval(() => {
  if (!document.hidden && navigator.onLine) void sync()
}, pollMs)
