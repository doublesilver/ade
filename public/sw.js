// 폰의 알림을 받고, 신호가 없을 때 껍데기 화면을 띄운다. 대화와 카드(/api, /ws)는 손대지 않아 폰에 남지 않는다.
const NAME = 'shell-1', SHELL = ['/', '/phone.js', '/phone.css', '/phone.webmanifest', '/icon-192.png'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).catch(() => {})); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== NAME) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), key = u.pathname.startsWith('/s/') ? '/' : u.pathname;
  if (e.request.method !== 'GET' || u.origin !== location.origin || !SHELL.includes(key)) return;
  e.respondWith((async () => {
    const kept = () => caches.match(key);
    try {
      // 약한 신호에서는 답이 한참 안 온다. 새것을 먼저 찾되 오래 기다리지 않는다
      const r = await fetch(e.request, { signal: AbortSignal.timeout(5000) });
      if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(NAME).then((c) => c.put(key, copy))); return r; }
      return (r.status >= 500 && await kept()) || r;
    } catch { return (await kept()) ?? Response.error(); }
  })());
});
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* 아래의 기본 글로 띄운다. 아무것도 안 띄우면 브라우저가 알림 허락을 거둔다 */ }
  e.waitUntil(self.registration.showNotification(m.title || 'ADE', { body: m.body || '', tag: m.tag || 'ade', renotify: !m.silent, silent: !!m.silent, icon: '/icon-192.png', badge: '/badge.png', data: { path: m.path || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const path = e.notification.data?.path ?? '/';
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(path);
    open.postMessage({ path });
    return open.focus();
  })());
});
