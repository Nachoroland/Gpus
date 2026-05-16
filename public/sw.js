/**
 * sw.js — GPUBOT Service Worker
 * Receives Web Push messages and shows notifications.
 * Must be served from the root of the domain.
 */

const CACHE_NAME = 'gpubot-v3';

// ─── INSTALL / ACTIVATE ───────────────────────────────────────────────────────
self.addEventListener('install',  () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// ─── PUSH EVENT ───────────────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    data = { title: '[GPUBOT]', body: event.data ? event.data.text() : 'Nueva alerta de precio' };
  }

  const title   = data.title   || '[GPUBOT] Nueva alerta';
  const options = {
    body:              data.body   || '',
    icon:              data.icon   || '/icon-192.png',
    badge:             data.badge  || '/icon-192.png',
    tag:               data.tag    || 'gpubot-alert',
    data:              { url: data.url || '/' },
    requireInteraction: false,
    vibrate:           [200, 100, 200],
    actions: [
      { action: 'open',    title: '🛒 Ver oferta' },
      { action: 'dismiss', title: '✕ Cerrar'      },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// ─── NOTIFICATION CLICK ───────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') return;

  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // If there's already a tab open, focus it and navigate
      for (const client of clients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.focus();
          if (targetUrl !== '/') client.navigate(targetUrl);
          return;
        }
      }
      // Otherwise open a new tab
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
