// Primero la red; si falla o tarda más de 4 segundos, la última copia. La API nunca se guarda.
const CAJA = 'mibus-4', ESPERA = 4_000;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const c of await caches.keys()) if (c.startsWith('mibus-') && c !== CAJA) await caches.delete(c);
  await clients.claim();
})()));
async function guardar(caja, clave, r) {
  const ruta = new URL(clave, location.href).pathname;
  for (const k of await caja.keys()) if (new URL(k.url).pathname === ruta && k.url !== clave) await caja.delete(k); // no junta versiones viejas
  await caja.put(clave, r);
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  e.respondWith((async () => {
    const caja = await caches.open(CAJA);
    const clave = u.pathname.endsWith('/flota.json') ? u.origin + u.pathname : u.href; // se pide con un número distinto cada minuto
    const copia = await caja.match(clave);
    const red = fetch(e.request, { cache: 'no-cache' }).then((r) => {
      if (r.ok && !r.redirected) e.waitUntil(guardar(caja, clave, r.clone()).catch(() => {}));
      return r;
    });
    if (!copia) return red;
    return Promise.race([red, new Promise((ok) => setTimeout(ok, ESPERA, copia))]).catch(() => copia);
  })());
});
