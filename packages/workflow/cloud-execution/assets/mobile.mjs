/** Mobile workspace client. Session validation precedes every restoration of private content. */
const { t, pollMs, limit } = JSON.parse(document.querySelector('#copy').textContent)
const by = (id) => document.getElementById(id)
const sessionKey = 'workplace.mobile.session.v1'
const requestKey = 'workplace.mobile.request.v1'
const read = (key) => JSON.parse(sessionStorage.getItem(key) || 'null')
let session = read(sessionKey)
let generation = 0
let documentRequest = 0
let refreshing = false
let writing = false
let fileReview, selected, proposal, openedJob
let documentVersion = '',
  historyVersion = '',
  libraryVersion = ''
const status = (key) => {
  by('status').textContent = t[key]
}
const usagePage = () => Boolean(by('usage')) && location.hash === '#usage'
let usageLoaded = false
function clearUsage() {
  usageLoaded = false
  if (!by('usage')) return
  by('unit-balance').textContent = ''
  by('payment-notices').hidden = true
  for (const id of ['payment-items', 'unit-entries', 'usage-session', 'model-entries']) by(id).replaceChildren()
}
const teamPage = () => location.hash === '#team'
function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
function button(text, action) {
  const node = element('button', text)
  node.type = 'button'
  node.onclick = () => {
    void action()
  }
  return node
}
function clearDecision() {
  proposal = undefined
  by('decision').hidden = true
  for (const id of ['decision-action', 'decision-document', 'decision-by', 'decision-base', 'decision-text'])
    by(id).textContent = ''
}
function clearDocument() {
  ++documentRequest
  clearDecision()
  selected = undefined
  documentVersion = ''
  by('document').hidden = true
  by('document-name').textContent = by('document-text').textContent = ''
  by('proposals').replaceChildren()
}
function clearReview() {
  fileReview = undefined
  by('review').hidden = true
  by('task').hidden = false
  for (const id of ['review-title', 'review-name', 'review-size', 'review-account']) by(id).textContent = ''
}
function closeResult() {
  openedJob = undefined
  by('output').hidden = true
  by('report').textContent = ''
}
function forget(message) {
  ++generation
  session = undefined
  sessionStorage.removeItem(sessionKey)
  sessionStorage.removeItem(requestKey)
  clearUsage()
  clearReview()
  clearDocument()
  closeResult()
  historyVersion = libraryVersion = ''
  by('history').replaceChildren()
  by('library-files').replaceChildren()
  by('task').reset()
  by('login').reset()
  by('home').hidden = true
  by('login').hidden = false
  status(message)
}
function fail(error) {
  if (error.name === 'AbortError') return
  if (error.expired) {
    forget('expired')
    return
  }
  if (!navigator.onLine || error instanceof TypeError) status('offline')
  else if (error.status === 403 || error.status === 404) status('accessEnded')
  else status(error.status >= 400 && error.status < 500 ? 'rejected' : 'unavailable')
}
async function api(path, options = {}) {
  const identity = session,
    version = generation
  const assertCurrent = () => {
    if (session !== identity || generation !== version) throw new DOMException('View changed', 'AbortError')
  }
  let response
  try {
    response = await fetch(path, {
      cache: 'no-store',
      redirect: 'error',
      ...options,
      headers: {
        ...(identity ? { authorization: 'Bearer ' + identity.token } : {}),
        ...options.headers,
      },
    })
  } catch (error) {
    assertCurrent()
    throw error
  }
  assertCurrent()
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}))
    assertCurrent()
    const error = new Error(problem.error)
    error.status = response.status
    error.expired = Boolean(
      identity && (response.status === 401 || (response.status === 403 && problem.error === 'access-refused')),
    )
    throw error
  }
  const value = response.headers.get('content-type')?.startsWith('text/plain')
    ? await response.text()
    : await response.json()
  assertCurrent()
  return value
}
function post(body) {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}
function paintHistory(items) {
  const version = JSON.stringify(items)
  if (version === historyVersion) return
  historyVersion = version
  by('history').replaceChildren(
    ...items.map((item) => {
      const row = element('li', ''),
        label = element('div', '')
      row.dataset.job = item.id
      label.append(
        element('strong', item.title),
        element('div', item.filename + ' · ' + t[item.state === 'review' ? 'reviewState' : item.state]),
      )
      row.append(label)
      if (item.state === 'succeeded') row.append(button(t.open, () => openReport(item.id)))
      return row
    }),
  )
  if (!items.length) by('history').append(element('li', t.empty))
}
async function openReport(id) {
  const job = id
  openedJob = id
  by('report').textContent = ''
  by('output').hidden = true
  try {
    const report = await api('/jobs/' + id + '/result')
    if (openedJob !== job) return
    by('report').textContent = report
    by('output').hidden = false
  } catch (error) {
    if (openedJob === job) fail(error)
  }
}
function paintLibrary(items) {
  const version = JSON.stringify(items)
  if (version === libraryVersion) return
  libraryVersion = version
  by('library-files').replaceChildren(
    ...items.map((item) => {
      const row = element('li', '')
      row.append(button(item.name, () => selectDocument(item)))
      return row
    }),
  )
  if (!items.length) by('library-files').append(element('li', t.noShared))
}
async function selectDocument(item) {
  clearDocument()
  selected = { id: item.id, owner: item.owner }
  try {
    await loadDocument()
  } catch (error) {
    fail(error)
  }
}
async function loadDocument() {
  const selection = selected
  if (!selection) return
  const sequence = ++documentRequest
  let doc
  try {
    doc = await api('/mobile/library?' + new URLSearchParams(selection))
  } catch (error) {
    if (sequence !== documentRequest) return
    clearDocument()
    throw error
  }
  if (sequence !== documentRequest) return
  const version = JSON.stringify([doc.name, doc.versions, doc.suggestions, doc.role])
  if (version === documentVersion) return
  documentVersion = version
  const offered = doc.role === 'owner' ? doc.suggestions.filter((s) => s.state === 'pending') : []
  if (proposal && !offered.some((s) => s.id === proposal.suggestion)) clearDecision()
  by('document').hidden = false
  by('document-name').textContent = doc.name
  by('document-text').textContent = doc.versions.at(-1).text
  by('suggestions').hidden = !offered.length
  by('proposals').replaceChildren(
    ...offered.map((s) => {
      const row = element('li', '')
      row.dataset.suggestion = s.id
      row.append(element('div', s.by + ' · ' + t.base + ' ' + s.base), element('pre', s.text))
      const controls = element('div', '')
      controls.className = 'actions'
      for (const accept of [true, false])
        controls.append(
          button(t[accept ? 'accept' : 'reject'], () => {
            proposal = { ...selection, op: crypto.randomUUID(), suggestion: s.id, accept }
            by('decision-action').textContent = t[accept ? 'acceptDetail' : 'rejectDetail']
            by('decision-document').textContent = doc.name
            by('decision-by').textContent = s.by
            by('decision-base').textContent = String(s.base)
            by('decision-text').textContent = s.text
            by('decision').hidden = false
            by('decision-heading').focus()
          }),
        )
      row.append(controls)
      return row
    }),
  )
}
async function loadModel() {
  const id = by('usage-session').value
  by('model-entries').replaceChildren()
  if (!id) return
  try {
    const { turns } = await api('/mobile/usage/model?' + new URLSearchParams({ session: id }))
    if (!usagePage() || id !== by('usage-session').value) return
    by('model-entries').replaceChildren(...turns.map(({ turn, usage }) => {
      const item = element('li', t.turn + ' ' + turn + ' · ' + (usage ? usage.totalTokens + ' ' + t.tokens : t.unknownUsage))
      if (usage) {
        const counts = [[t.inputTokens, usage.uncachedInputTokens], [t.outputTokens, usage.outputTokens],
          [t.cacheRead, usage.cacheReadTokens], [t.cacheWrite, usage.cacheWriteTokens]]
        item.append(element('small', counts.filter(([, n]) => n !== undefined).map(([label, n]) => label + ' ' + n).join(' · ')))
        if (usage.routes) item.append(element('small', usage.routes.map(r => r.provider + ' / ' + r.model).join(', ')))
      }
      return item
    }))
    if (!turns.length) by('model-entries').append(element('li', t.noTurns))
  } catch (error) { fail(error) }
}
async function loadUsage(sequence) {
  const data = await api('/mobile/usage')
  if (sequence !== refreshSequence || !usagePage()) return
  by('unit-balance').textContent = t.availableUnits + ' · ' + data.remaining
  by('unit-entries').replaceChildren(...data.items.map(row => {
    const item = element('li', t[row.state] + ' ' + row.units + ' · ' + t.rate + ' ' + row.version)
    item.append(element('small', row.id))
    return item
  }))
  if (!data.items.length) by('unit-entries').append(element('li', t.noUsage))
  by('payment-notices').hidden = !data.payments?.length
  by('payment-items').replaceChildren(...(data.payments ?? []).map(n => element('li',
    (n.kind === 'refund' ? t.refundNotice : t.paidNotice) + ' · ' + n.order + ' · ' + n.currency + ' · ' + n.amountMinor + ' ' + t.minorUnits)))
  const select = by('usage-session'), previous = select.value
  select.replaceChildren(new Option(t.chooseSession, ''), ...data.sessions.map(id => new Option(id, id)))
  select.value = data.sessions.includes(previous) ? previous : ''
  usageLoaded = true
  await loadModel()
}
if (by('usage-session')) by('usage-session').onchange = loadModel
async function refresh(force = false) {
  if (!session || document.hidden || !navigator.onLine) return
  if (refreshing && !force) return
  const current = ++refreshSequence,
    version = generation
  refreshing = true
  try {
    await api('/mobile/session')
    if (current !== refreshSequence) return
    by('home').hidden = false
    by('login').hidden = true
    by('tasks').hidden = teamPage() || usagePage()
    by('team').hidden = !teamPage()
    if (by('usage')) by('usage').hidden = !usagePage()
    by('desktop-help').hidden = usagePage()
    if (usagePage()) {
      if (!usageLoaded || force) await loadUsage(current)
    } else if (teamPage()) {
      const index = await api('/mobile/library')
      if (current !== refreshSequence || !teamPage()) return
      paintLibrary(index.items)
      if (selected && !index.items.some((d) => d.owner === selected.owner && d.id === selected.id)) {
        clearDocument()
        status('accessEnded')
        return
      }
      await loadDocument()
    } else {
      const { items } = await api('/mobile/jobs')
      if (current !== refreshSequence || teamPage()) return
      paintHistory(items)
      const pending = read(requestKey)
      if (pending && items.some((r) => r.id === pending.id)) sessionStorage.removeItem(requestKey)
      if (pending && !items.some((r) => r.id === pending.id)) {
        status('unknown')
        return
      }
    }
    if (by('status').textContent === t.waiting || by('status').textContent === t.offline || force) status('ready')
  } catch (error) {
    if (version !== generation || current !== refreshSequence) return
    if (usagePage()) clearUsage()
    if (teamPage() && !error.expired) {
      clearDocument()
      by('library-files').replaceChildren()
      libraryVersion = ''
      if (error.status === 404) {
        status('libraryUnavailable')
        return
      }
    }
    fail(error)
  } finally {
    if (current === refreshSequence) refreshing = false
  }
}
let refreshSequence = 0
by('login').onsubmit = async (event) => {
  event.preventDefault()
  if (writing) return
  writing = true
  const form = event.currentTarget
  try {
    const signedIn = await api('/mobile/login', post({ user: form.elements.user.value, key: form.elements.key.value }))
    session = signedIn
    ++generation
    sessionStorage.setItem(sessionKey, JSON.stringify(signedIn))
    form.reset()
    status('waiting')
    await refresh(true)
  } catch (error) {
    if (error.status === 401 || error.status === 403) status('tryAgain')
    else fail(error)
  } finally {
    writing = false
  }
}
by('logout').onclick = async () => {
  if (!session) return
  try {
    await api('/mobile/logout', { method: 'POST' })
    forget('signedOut')
  } catch (error) {
    fail(error)
  }
}
by('task').onsubmit = async (event) => {
  event.preventDefault()
  if (writing || !session) return
  const form = event.currentTarget
  const file = form.elements.file.files[0],
    title = form.elements.title.value.trim()
  if (!title || !file || file.size > limit || !/\.(?:txt|md|markdown)$/iu.test(file.name)) {
    status('invalid')
    return
  }
  const owner = session,
    version = generation
  writing = true
  try {
    const bytes = await file.arrayBuffer()
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (text.includes('\0')) throw new Error('binary')
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('')
    if (session !== owner || version !== generation) return
    const prior = read(requestKey)
    const id =
      prior && prior.hash === hash && prior.filename === file.name && prior.title === title
        ? prior.id
        : crypto.randomUUID()
    fileReview = { id, title, filename: file.name, hash, bytes }
    by('task').hidden = true
    by('review-title').textContent = title
    by('review-name').textContent = file.name
    by('review-size').textContent = String(file.size)
    by('review-account').textContent = session.org + ' / ' + session.user
    by('review').hidden = false
    by('review-heading').focus()
  } catch (_invalidText) {
    status('invalid')
  } finally {
    writing = false
  }
}
by('cancel-review').onclick = () => {
  if (!writing) {
    clearReview()
    by('task').elements.title.focus()
  }
}
by('confirm').onclick = async () => {
  if (writing || !session || !fileReview) return
  if (!navigator.onLine) {
    status('offline')
    return
  }
  writing = true
  by('confirm').disabled = true
  const { id, title, filename, hash, bytes } = fileReview
  try {
    sessionStorage.setItem(requestKey, JSON.stringify({ id, title, filename, hash }))
    status('pending')
    await api('/mobile/jobs/' + id + '?' + new URLSearchParams({ filename, title }), {
      method: 'PUT',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes,
    })
    sessionStorage.removeItem(requestKey)
    by('task').reset()
    clearReview()
    await refresh(true)
    if (session) status('approved')
  } catch (error) {
    if (error.expired || error.name === 'AbortError') fail(error)
    else if ([400, 403, 409, 413, 415].includes(error.status)) {
      if (read(requestKey)?.id === id) sessionStorage.removeItem(requestKey)
      status('rejected')
    } else status('unknown')
  } finally {
    writing = false
    by('confirm').disabled = false
  }
}
by('cancel-decision').onclick = () => {
  if (!writing) clearDecision()
}
by('confirm-decision').onclick = async () => {
  if (writing || !session || !proposal) return
  if (!navigator.onLine) {
    status('offline')
    return
  }
  writing = true
  by('confirm-decision').disabled = true
  try {
    await api('/mobile/library/review', post(proposal))
    clearDecision()
    await refresh(true)
    if (session) status('applied')
  } catch (error) {
    await refresh(true)
    fail(error)
  } finally {
    writing = false
    by('confirm-decision').disabled = false
  }
}
by('refresh').onclick = () => refresh(true)
window.addEventListener('hashchange', () => {
  clearUsage()
  if (teamPage() || usagePage()) closeResult()
  else clearDocument()
  by('team').hidden = !teamPage()
  by('tasks').hidden = teamPage() || usagePage()
  if (by('usage')) by('usage').hidden = !usagePage()
  void refresh(true)
})
function conceal() {
  ++generation
  ++refreshSequence
  refreshing = false
  clearUsage()
  by('home').hidden = true
  clearDocument()
  closeResult()
  by('history').replaceChildren()
  by('library-files').replaceChildren()
  historyVersion = libraryVersion = ''
}
function restore() {
  if (!session) return
  if (!navigator.onLine) {
    status('offline')
    return
  }
  status('waiting')
  void refresh(true)
}
window.addEventListener('offline', () => {
  conceal()
  status('offline')
})
window.addEventListener('online', restore)
window.addEventListener('pagehide', conceal)
window.addEventListener('pageshow', restore)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) conceal()
  else restore()
})
setInterval(() => {
  if (!writing) void refresh()
}, pollMs)
by('login').hidden = Boolean(session)
if (session) restore()
else status('signInNeeded')
