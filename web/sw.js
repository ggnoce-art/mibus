// Primero la red; si falla, la última copia. La API nunca se guarda.
const CAJA = 'mibus-3';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const c of await caches.keys()) if (c.startsWith('mibus-') && c !== CAJA) await caches.delete(c);
  await clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  e.respondWith((async () => {
    const caja = await caches.open(CAJA);
    const clave = u.pathname.endsWith('/flota.json') ? u.pathname : e.request; // se pide con un número distinto cada minuto
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok) await caja.put(clave, r.clone());
      return r;
    } catch (err) {
      const copia = await caja.match(clave);
      if (copia) return copia;
      throw err;
    }
  })());
});
