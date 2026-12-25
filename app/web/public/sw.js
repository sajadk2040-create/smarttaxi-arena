/* SmartTaxi service worker: app shell for fast/offline start, and notifications. The API and the map tiles are never cached. */
const VERSION = 'v1';
const SHELL = `smarttaxi-shell-${VERSION}`;
const ASSETS = `smarttaxi-assets-${VERSION}`;
const PRECACHE = ['/', '/manifest.webmanifest', '/icon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== SHELL && n !== ASSETS).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

function offlinePage() {
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body dir="rtl" style="font-family:sans-serif;padding:2rem"><h1>SmartTaxi</h1><p>اتصال اینترنت برقرار نیست. پس از اتصال دوباره صفحه را باز کنید.</p>', {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

// Every page of this single-page app is the same index.html, so one cached copy under "/" serves all navigations.
async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  const network = fetch(request).then((res) => {
    if (res.ok) cache.put('/', res.clone());
    return res;
  });
  const cached = await cache.match('/');
  if (!cached) return network.catch(() => offlinePage());
  // a slow network must not leave a driver staring at a blank screen
  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), 4000));
  return Promise.race([network.catch(() => cached), timeout]);
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => undefined);
  return hit || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/tiles/') || request.headers.has('range')) return;
  // the app compares this page with the one it is running (see appUpdate.ts): it must always come from the network
  if (url.pathname === '/index.html') return;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request));
  } else {
    event.respondWith(staleWhileRevalidate(request));
  }
});

// tapping a notification brings the app to the front
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) if ('focus' in client) return client.focus();
      return self.clients.openWindow('/');
    }),
  );
});

// ready for Web Push once the app is served over HTTPS: { "title": "...", "body": "..." }
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'SmartTaxi', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'SmartTaxi', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      tag: 'smarttaxi',
      lang: 'fa',
      dir: 'rtl',
    }),
  );
});
