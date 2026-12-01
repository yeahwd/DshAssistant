/** Keep only the public page and module available when a registered device is offline. */
const cacheName = 'workplace-sync-shell-v1'
const pages = ['/?lang=en', '/?lang=zh', '/client.mjs']
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(pages)))
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname !== '/' && url.pathname !== '/client.mjs') return
  const language = url.searchParams.get('lang') ?? event.request.headers.get('accept-language') ?? 'zh'
  const key = url.pathname === '/' ? '/?lang=' + (language.startsWith('en') ? 'en' : 'zh') : '/client.mjs'
  event.respondWith(
    fetch(event.request).catch(async () => (await caches.match(key, { cacheName })) ?? Response.error()),
  )
})
