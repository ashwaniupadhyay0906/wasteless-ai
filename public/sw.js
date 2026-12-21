// WasteLess AI service worker — keeps the dashboard shell available offline.
// API calls are never cached (daily logs made offline are queued by the app itself).
const CACHE = 'wl-shell-v1.24';
const SHELL = ['/app', '/app/app.js', '/css/app.css', '/icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;
  // network first, cache as fallback (so updates arrive immediately when online)
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok && (SHELL.includes(url.pathname) || url.pathname.startsWith('/app') || url.pathname.startsWith('/console'))) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || (e.request.mode === 'navigate' ? caches.match('/app') : undefined))));
});

// phone / browser push notifications (v1.02)
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'WasteLess AI', { body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: d.url || '/app' }, tag: d.tag }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/app';
  // v1.18: admin (/console) and panel (/app) tabs are separate
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => { for (const c of list) if (new URL(c.url).pathname.startsWith(url.startsWith('/console') ? '/console' : '/app')) { c.focus(); return c.navigate ? c.navigate(url) : null; } return self.clients.openWindow(url); }));
});
