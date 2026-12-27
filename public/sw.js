// VISION AVAX FOREX service worker — notifications + conservative static/media caching.
const CACHE_NAME = 'vaf-sw-v5';
const ICON_URL = '/og-image.jpg';
const MAX_IMAGE_ENTRIES = 80;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try { await cache.add('/'); } catch {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const publicStorageImage = request.destination === 'image' && url.pathname.includes('/storage/v1/object/public/');
  if (url.origin !== self.location.origin && !publicStorageImage) return;
  if (url.origin === self.location.origin &&
      (url.pathname.startsWith('/rest/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/storage/'))) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put('/', response.clone());
        return response;
      } catch {
        return (await cache.match(request)) || (await cache.match('/')) || Response.error();
      }
    })());
    return;
  }

  const isImage = request.destination === 'image';
  const isStatic = ['script', 'style', 'font'].includes(request.destination) ||
    /\.(?:js|css|woff2?)$/i.test(url.pathname);
  if (!isImage && !isStatic) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      if (isImage) {
        event.waitUntil(fetch(request).then(async response => {
          if (response.ok) {
            await cache.put(request, response.clone());
            const keys = await cache.keys();
            const images = keys.filter(key => key.destination === 'image');
            if (images.length > MAX_IMAGE_ENTRIES) {
              await Promise.all(images.slice(0, images.length - MAX_IMAGE_ENTRIES).map(key => cache.delete(key)));
            }
          }
        }).catch(() => {}));
      }
      return cached;
    }
    try {
      const response = await fetch(request);
      if ((response.ok || response.type === 'opaque') && (isStatic || isImage)) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return cached || Response.error();
    }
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
  try { data = event.data ? event.data.json() : {}; }
  catch { data = { body: event.data?.text() || '' }; }
  const notification = data.notification || {};
  const title = data.title || notification.title || 'VISION AVAX FOREX';
  const body = data.body || notification.body || '';
  const icon = data.icon || notification.icon || ICON_URL;
  const url = data.url || data.data?.url || '/';
  event.waitUntil(self.registration.showNotification(title, {
    body, icon, badge: '/favicon.ico', tag: data.tag || 'push_' + Date.now(),
    data: { url }, vibrate: [200, 100, 200], requireInteraction: false,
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
