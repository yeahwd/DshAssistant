/** Release controls stay in the authenticated tab. Draft and published HTML open on a separate host. */
const by = (id) => document.getElementById(id)
const t = JSON.parse(by('copy').textContent)
let staging,
  token,
  index,
  current,
  pending,
  busy = false
async function api(path, data, binary = false) {
  const response = await fetch('/publication/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok) throw Object.assign(new Error(), { status: response.status })
  return binary ? response.blob() : response.json()
}
function link(id, url) {
  const a = by(id)
  a.hidden = !url
  if (url) a.href = url
  else a.removeAttribute('href')
}
function signedOut() {
  staging = undefined
  token = index = current = pending = undefined
  by('manage').hidden = true
  by('login').hidden = false
  by('site').replaceChildren()
  by('version').replaceChildren()
  by('stage').reset()
  by('miniVersions').replaceChildren()
  by('mini').reset()
  link('draftLink', null)
  link('live', null)
  by('confirm').close()
}
async function run(operation) {
  if (busy) return
  busy = true
  by('manage').inert = true
  by('notice').textContent = t.busy
  try {
    by('notice').textContent = (await operation()) ?? ''
  } catch (e) {
    if ([401, 403].includes(e.status)) {
      signedOut()
      by('notice').textContent = t.denied
    } else by('notice').textContent = e.status === 409 ? t.conflict : e.status === 415 ? t.invalid : t.failed
  } finally {
    busy = false
    by('manage').inert = false
  }
}
function versionControls() {
  link('draftLink', null)
  if (!current) return
  const versions = current.versions.map((v) => v.object)
  const choice = by('version').value
  by('publish').textContent = !current.active
    ? t.publish
    : versions.indexOf(choice) < versions.indexOf(current.active)
      ? t.rollback
      : t.update
  by('publish').disabled = choice === current.active || index.mode === 'preview-only'
}
function selectSite() {
  staging = undefined
  current = index.sites.find((s) => s.id === by('site').value)
  by('stage').reset()
  by('stage').elements.title.value = current?.title ?? ''
  by('releases').hidden = !current
  link('draftLink', null)
  link('live', current?.url)
  if (!current) return
  by('version').replaceChildren(
    ...current.versions.map(
      (v, i) => new Option(t.versionName + ' ' + (i + 1) + ' · ' + v.sha256.slice(0, 12), v.object),
    ),
  )
  by('version').value = current.versions.at(-1).object
  by('withdraw').disabled = !current.active
  by('state').textContent = current.active
    ? t.online + ' ' + (1 + current.versions.findIndex((v) => v.object === current.active))
    : t.draft
  versionControls()
}
async function refresh(id = by('site').value) {
  index = await api('index')
  by('miniVersions').replaceChildren(...index.miniVersions.map(item => new Option(item.version+' · '+item.title, String(item.version))))
  by('miniVersions').selectedIndex = index.miniVersions.length-1
  by('downloadMini').disabled = !index.miniVersions.length
  by('login').hidden = true
  by('manage').hidden = false
  by('empty').hidden = !!index.sites.length
  by('mode').textContent = index.mode === 'preview-only' ? t.unavailable : t[index.mode]
  by('site').replaceChildren(new Option(t.newSite, ''), ...index.sites.map((s) => new Option(s.title, s.id)))
  by('site').value = index.sites.some((s) => s.id === id) ? id : (index.sites[0]?.id ?? '')
  selectSite()
}
by('login').onsubmit = (e) => {
  e.preventDefault()
  void run(async () => {
    const { user, key } = by('login').elements
    try {
      token = (await api('login', { user: user.value, key: key.value })).token
    } finally {
      key.value = ''
    }
    await refresh()
  })
}
by('logout').onclick = () =>
  run(async () => {
    await api('logout', {})
    signedOut()
  })
by('refresh').onclick = () => run(() => refresh())
by('site').onchange = selectSite
by('version').onchange = versionControls
by('stage').oninput = () => {
  staging = undefined
}
by('stage').onsubmit = (e) => {
  e.preventDefault()
  void run(async () => {
    const { title, file, existing } = by('stage').elements
    if (!!file.files.length === !!existing.value.trim()) return t.choose
    staging ??= { site: current?.id ?? crypto.randomUUID(), object: existing.value.trim() || crypto.randomUUID() }
    const { site, object } = staging
    if (file.files.length) {
      const result = await fetch('/objects/' + object, {
        method: 'PUT',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' },
        body: file.files[0],
      })
      if (!result.ok) throw Object.assign(new Error(), { status: result.status })
    }
    await api('change', { action: 'stage', site, revision: current?.revision ?? 0, title: title.value, object })
    await refresh(site)
    return t.ready
  })
}
by('preview').onclick = () =>
  run(async () => {
    const result = await api('preview', { site: current.id, object: by('version').value })
    link('draftLink', result.url)
    return t.previewReady
  })
function confirm(action) {
  pending = {
    action,
    site: current.id,
    revision: current.revision,
    ...(action === 'publish' ? { object: by('version').value } : {}),
  }
  by('heading').textContent = action === 'publish' ? by('publish').textContent : t.withdraw
  by('question').textContent = action === 'publish' ? t.publishConfirm : t.withdrawConfirm
  by('confirm').showModal()
}
by('publish').onclick = () => confirm('publish')
by('withdraw').onclick = () => confirm('withdraw')
by('cancel').onclick = () => by('confirm').close()
by('yes').onclick = () => {
  const op = pending
  by('confirm').close()
  void run(async () => {
    await api('change', op)
    await refresh(op.site)
    return t.done
  })
}
by('mini').onsubmit = (e) => {
  e.preventDefault()
  void run(async () => {
    const { title, body } = by('mini').elements
    const blob = await api('mini-project', { title: title.value, body: body.value }, true)
    download(blob)
  })
}

function download(blob) {
  const href = URL.createObjectURL(blob),
    a = document.createElement('a')
  a.href = href
  a.download = 'mini-program.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}
by('saveMini').onclick = () => run(async () => {
  const { title, body } = by('mini').elements
  if (!by('mini').reportValidity()) return
  await api('mini-version', {base:index.miniVersions.length,content:{title:title.value,body:body.value}})
  await refresh()
  return t.done
})
by('downloadMini').onclick = () => run(async () => {
  download(await api('mini-export',{version:Number(by('miniVersions').value)},true))
})
