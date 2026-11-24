const CACHE_NAME = 'squidread-shell-v16';
// Relative to this script, so the reader works from any folder (omrilotan.com/squidread/reader/).
// The mascot and favicon are the website's, one folder up.
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'vendor/idb.js',
  '../favicon.png',
  '../icon.png',
  'vendor/jszip.min.js',
  'vendor/epub.min.js',
];

self.addEventListener('install', (event) => {
  console.info('[squidread-sw] install');
  // All or nothing: if any file fails, this version doesn't install and the one before keeps
  // serving, so the reader still works offline. `cache: 'reload'` skips the browser's own
  // HTTP cache, which could otherwise hand this version the previous version's files.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS.map((asset) => new Request(asset, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  console.info('[squidread-sw] activate');
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Don't intercept blob URLs or data URLs - let them pass through
  if (request.url.startsWith('blob:') || request.url.startsWith('data:')) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        console.debug('[squidread-sw] cache hit:', request.url);
        return cached;
      }
      console.debug('[squidread-sw] fetch:', request.url);
      return fetch(request).catch(() => {
        // Fallback for offline or failed requests
        console.warn('[squidread-sw] fetch failed:', request.url);
        return new Response('Offline', { status: 503 });
      });
    })
  );
});
