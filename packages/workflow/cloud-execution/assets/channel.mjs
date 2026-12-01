/** This tab's login controls its own Feishu route. */
const by = (id) => document.getElementById(id)
const t = JSON.parse(by('copy').textContent)
let token,
  view,
  busy = false
async function api(path, data) {
  const res = await fetch('/assistant/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!res.ok) throw Object.assign(new Error(), { status: res.status })
  return res.json()
}
function leave() {
  token = view = undefined
  by('home').hidden = true
  by('login').hidden = false
  for (const id of ['tasks', 'chat', 'binding', 'input', 'toggle']) by(id).replaceChildren()
}
async function refresh() {
  view = await api('status')
  by('login').hidden = true
  by('home').hidden = false
  by('chat').textContent = view.chat ?? t.unavailable
  by('binding').textContent = view.chat ? (view.bound ? t.bound : t.waiting) : ''
  const choices = by('expert')
  choices.replaceChildren(...view.experts.map(id => new Option(id === 'document-statistics' ? t.statistics : t.openItems, id)))
  choices.value = view.expert ?? ''
  choices.disabled = view.bound || !view.chat
  by('input').textContent = view.attachments ? t.file : t.text
  by('toggle').textContent = view.bound ? t.unbind : t.bind
  by('toggle').hidden = !view.chat
  const items = view.items.map((item) => t[item.state] + ' · ' + item.id)
  by('tasks').replaceChildren(
    ...(items.length ? items : [t.empty]).map((text) => {
      const li = document.createElement('li')
      li.textContent = text
      return li
    }),
  )
}
async function run(action) {
  if (busy) return
  busy = true
  try {
    await action()
    by('notice').textContent = ''
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      leave()
      by('notice').textContent = t.expired
    } else by('notice').textContent = t.failed
  } finally {
    busy = false
  }
}
by('login').onsubmit = (event) => {
  event.preventDefault()
  const { user, key } = event.target.elements
  void run(async () => {
    try {
      token = (await api('login', { user: user.value, key: key.value })).token
    } finally {
      key.value = ''
    }
    await refresh()
  })
}
by('refresh').onclick = () => run(refresh)
by('toggle').onclick = () =>
  run(async () => {
    await api(view.bound ? 'unbind' : 'bind', view.bound ? {} : { expert: by('expert').value })
    await refresh()
  })
by('logout').onclick = () =>
  run(async () => {
    await api('logout', {})
    leave()
  })
