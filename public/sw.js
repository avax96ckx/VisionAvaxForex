// Service Worker for VISION AVAX FOREX — v4
// Handles native browser notifications, background push, caching, and click routing.

const CACHE_NAME = 'vaf-sw-v4';
const ICON_URL = '/og-image.jpg';

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
  })());
});

self.addEventListener('message', event => {
  if (!event.data) return;
  if (event.data.type === 'SHOW_NOTIFICATION') {
    const { title, options = {} } = event.data;
    event.waitUntil(self.registration.showNotification(title || 'VISION AVAX FOREX', {
      body: options.body || '',
      icon: options.icon || ICON_URL,
      badge: options.badge || '/favicon.ico',
      tag: options.tag || 'vaf_' + Date.now(),
      data: options.data || { url: '/' },
      vibrate: options.vibrate || [200, 100, 200],
      requireInteraction: false,
      silent: options.silent ?? false,
      actions: options.actions || [],
    }));
  }
  if (event.data.type === 'PING') event.source?.postMessage({ type: 'PONG' });
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const target = event.notification.data?.url || '/';
  event.waitUntil(openOrFocusWindow(target));
});

self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() || '' };
  }
  const notification = data.notification || {};
  const title = data.title || notification.title || 'VISION AVAX FOREX';
  const body = data.body || notification.body || '';
  const icon = data.icon || notification.icon || ICON_URL;
  const url = data.url || data.data?.url || '/';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon,
    badge: '/favicon.ico',
    tag: data.tag || 'push_' + Date.now(),
    data: { url },
    vibrate: [200, 100, 200],
    requireInteraction: false,
  }));
});

async function openOrFocusWindow(url) {
  const destination = url.startsWith('http') ? url : self.location.origin + (url.startsWith('/') ? url : '/' + url);
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    if (client.url.startsWith(self.location.origin)) {
      await client.focus();
      if ('navigate' in client && client.url !== destination) {
        try { await client.navigate(destination); } catch {}
      }
      return;
    }
  }
  if (self.clients.openWindow) await self.clients.openWindow(destination);
}
