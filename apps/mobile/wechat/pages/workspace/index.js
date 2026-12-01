const deployment = require('../../deployment')
const copy = require('./copy')
const empty = { account: '', jobs: [], files: [], selected: null }
function configured() {
  return /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/i.test(deployment.origin)
}
function request(path, token, data, text = false) {
  return new Promise((resolve, reject) => wx.request({
    url: deployment.origin + path,
    method: data ? 'POST' : 'GET',
    header: token ? { authorization: 'Bearer ' + token } : {},
    data, dataType: text ? 'text' : 'json',
    success: r => r.statusCode === 200 ? resolve(r.data) : reject(r.statusCode),
    fail: () => reject(0),
  }))
}
function wechatCode() {
  return new Promise((resolve, reject) => wx.login({
    success: r => r.code ? resolve(r.code) : reject(403), fail: () => reject(0),
  }))
}
Page({
  data: { ...empty, t: copy.zh, status: '', password: '', busy: false, signedIn: false },
  onLoad() {
    const { language } = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
    const t = (language || '').toLowerCase().startsWith('en') ? copy.en : copy.zh
    this.generation = 0
    this.setData({ t, status: configured() ? t.needsLogin : t.setup })
    this.network = info => {
      if (!info.isConnected) this.conceal(this.data.t.offline)
      else if (this.visible && this.session) this.refresh()
    }
    wx.onNetworkStatusChange(this.network)
  },
  onShow() {
    this.visible = true
    if (this.session) this.refresh()
    else this.setData({ status: configured() ? this.data.t.needsLogin : this.data.t.setup })
  },
  onHide() { this.visible = false; this.conceal('') },
  onUnload() { wx.offNetworkStatusChange(this.network); this.visible = false; this.session = null; this.generation++ },
  conceal(status) {
    this.generation++
    this.setData({ ...empty, busy: false, signedIn: Boolean(this.session), password: '', status })
  },
  failure(code) {
    const t = this.data.t
    if (code === 401 || code === 403) {
      this.session = null
      this.conceal(code === 401 ? t.expired : t.refused)
    } else this.conceal(code === 0 ? t.offline : t.failed)
  },
  async login(event) {
    if (!configured() || this.data.busy) return
    const { user, key } = event.detail.value
    const version = ++this.generation
    this.setData({ busy: true, password: '' })
    try {
      const code = await wechatCode()
      if (version !== this.generation) return
      const auth = await request('/mobile/wechat/login', null, { user, key, code })
      if (version !== this.generation) {
        await request('/mobile/logout', auth.token, {})
        return
      }
      this.session = auth.token
      await this.refresh()
    } catch (error) { if (version === this.generation) this.failure(error) }
  },
  async refresh() {
    if (!this.session || !this.visible) return
    const token = this.session, version = ++this.generation, t = this.data.t
    this.setData({ ...empty, busy: true, signedIn: true })
    try {
      const actor = await request('/mobile/session', token)
      const { items } = await request('/mobile/jobs', token)
      let library
      try { library = await request('/mobile/library', token) }
      catch (error) { if (error !== 404) throw error }
      if (version !== this.generation) return
      const jobs = items.map(j => ({ ...j, label: t[j.state], stoppable: ['queued','starting','running'].includes(j.state) }))
      this.setData({ account: actor.org + ' / ' + actor.user, jobs, files: library ? library.items : [], busy: false, status: library ? t.ready : t.libraryUnavailable })
    } catch (error) { if (version === this.generation) this.failure(error) }
  },
  async open(event) {
    const { kind, index } = event.currentTarget.dataset
    const row = (kind === 'job' ? this.data.jobs : this.data.files)[index]
    if (!row || !this.session || this.data.busy) return
    const version = this.generation, token = this.session
    this.setData({ selected: null, busy: true })
    try {
      let name, text
      if (kind === 'job') {
        name = row.title
        text = await request('/jobs/' + encodeURIComponent(row.id) + '/result', token, undefined, true)
      } else {
        const doc = await request('/mobile/library?owner=' + encodeURIComponent(row.owner) + '&id=' + encodeURIComponent(row.id), token)
        name = doc.name
        text = doc.versions[doc.versions.length - 1].text
      }
      if (version === this.generation) this.setData({ selected: { name, text }, busy: false })
    } catch (error) { if (version === this.generation) this.failure(error) }
  },
  closeDetail() { this.setData({ selected: null }) },
  async cancel(event) {
    const row = this.data.jobs[event.currentTarget.dataset.index]
    if (!row || !row.stoppable || !this.session || this.data.busy) return
    const version = this.generation, token = this.session
    this.setData({ busy: true })
    try {
      const choice = await new Promise((resolve, reject) => wx.showModal({
        title: this.data.t.confirm, content: this.data.account + '\n' + row.title + '\n' + row.filename,
        success: resolve, fail: () => reject(0),
      }))
      if (version !== this.generation) return
      if (choice.confirm) await request('/mobile/jobs/' + encodeURIComponent(row.id) + '/cancel', token, {})
      if (version === this.generation) await this.refresh()
    } catch (error) { if (version === this.generation) this.failure(error) }
  },
  async logout() {
    const token = this.session
    this.session = null
    this.conceal(this.data.t.needsLogin)
    const version = this.generation
    if (token) {
      try { await request('/mobile/logout', token, {}) }
      catch (error) { if (version === this.generation) this.failure(error) }
    }
  },
})
