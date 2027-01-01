// Primero la red; si falla, la última copia. La API nunca se guarda.
const CAJA = 'mibus-2';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  e.respondWith((async () => {
    const caja = await caches.open(CAJA);
    try {
      const r = await fetch(e.request);
      if (r.ok) await caja.put(e.request, r.clone());
      return r;
    } catch (err) {
      const copia = await caja.match(e.request);
      if (copia) return copia;
      throw err;
    }
  })());
});
