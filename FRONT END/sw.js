const CACHE_NAME = 'pupsj-hub-v20261105-overlapfixed';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((k) => caches.delete(k)))
    ).then(() => {
      return self.registration.unregister();
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Always go directly to network
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
