const CACHE = 'myboard-v1';
const STATIC = [
  '/',
  '/index.html',
  '/app.js',
  '/style.css',
  '/js/api.js',
  '/js/router.js',
  '/js/state.js',
  '/js/icons.js',
  '/pages/auth.js',
  '/pages/tasks.js',
  '/pages/manage.js',
  '/pages/friends.js',
  '/pages/scoreboard.js',
  '/pages/proposals.js',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      Promise.allSettled(STATIC.map(url => cache.add(url).catch(() => {})))
    )
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // API calls: never intercept
  if (url.pathname.startsWith('/api/')) return;
  // Only same-origin GET
  if (url.origin !== self.location.origin || request.method !== 'GET') return;

  // Stale-while-revalidate: return cache immediately, update in background
  event.respondWith(
    caches.open(CACHE).then(cache =>
      cache.match(request).then(cached => {
        const networkFetch = fetch(request).then(response => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        }).catch(() => null);
        return cached ?? networkFetch;
      })
    )
  );
});
