const CACHE = 'crm-esphabit-v5';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css?v=4',
  './js/demo-data.js?v=4',
  './js/store.js?v=4',
  './js/app.js?v=4',
  './assets/logo-esphabit.png',
  './assets/icon-192.png',
  './manifest.webmanifest'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(ASSETS.map((u) => fetch(u, { cache: 'no-cache' }).then((r) => r.ok ? cache.put(u, r) : null).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.includes('script.google.com') || url.hostname.includes('googleusercontent.com')) {
    return;
  }
  const fetchReq = url.origin === self.location.origin ? new Request(req, { cache: 'no-cache' }) : req;
  event.respondWith(
    fetch(fetchReq)
      .then((res) => {
        if (res && res.status === 200 && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
});
