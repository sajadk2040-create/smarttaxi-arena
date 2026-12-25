// s034: receives Web Push messages and shows them as system notifications, also when the app is closed.
// It is a separate worker with its own scope (/push-scope/) so the existing /sw.js is left untouched.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  // browsers (Safari above all) require every push to show a notification
  event.waitUntil(
    self.registration.showNotification(data.title || 'SmartTaxi', {
      body: data.body || '',
      lang: 'fa',
      dir: 'rtl',
      icon: '/icons/icon-192.png',
      tag: data.id ? 'n-' + data.id : 'smarttaxi',
      vibrate: [200, 100, 200],
      data: { kind: data.kind || '' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const kind = (event.notification.data && event.notification.data.kind) || '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.postMessage({ type: 'open', kind: kind }); // the open app switches to the screen the notification is about
          return c.focus();
        }
      }
      return self.clients.openWindow(kind ? '/?open=' + encodeURIComponent(kind) : '/');
    }),
  );
});
