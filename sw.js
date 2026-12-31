const CACHE_NAME = 'callback-shell-v2'
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        // Refresh in background when online
        fetch(event.request).then((resp) => {
          if (resp && resp.ok) {
            caches.open(CACHE_NAME).then((c) => c.put(event.request, resp))
          }
        }).catch(() => {})
        return cached
      }
      return fetch(event.request).then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone()
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy))
        }
        return resp
      }).catch(() => caches.match('./index.html'))
    })
  )
})
