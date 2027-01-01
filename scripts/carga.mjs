// Prueba de carga. Úsala solo contra un servidor tuyo:
//   node scripts/carga.mjs http://localhost:3000 [usuarios] [segundos] [códigos de chofer separados por coma]
// Cada usuario abre la página y después pide el estado cada 5 segundos, como hace la app.
import http from 'node:http';
import https from 'node:https';
import { gunzipSync } from 'node:zlib';

const [url = 'http://localhost:3000', usuarios = 1000, segundos = 30, codigos = ''] = process.argv.slice(2);
const base = new URL(url), N = +usuarios, fin = Date.now() + segundos * 1000, web = base.protocol === 'https:' ? https : http;
const agente = new web.Agent({ keepAlive: true, maxSockets: Infinity });
const tiempos = [], fallas = new Map();
let bytes = 0, pedidos = 0;
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
function pedir(ruta, cuerpo) {
  return new Promise((ok) => {
    const t = performance.now();
    const falla = (x) => { fallas.set(x, (fallas.get(x) ?? 0) + 1); ok(null); };
    const r = web.request(new URL(ruta, base), { agent: agente, method: cuerpo ? 'POST' : 'GET', headers: { 'accept-encoding': 'gzip', ...(cuerpo && { 'content-type': 'application/json' }) } }, (res) => {
      const trozos = [];
      res.on('data', (x) => { bytes += x.length; trozos.push(x); });
      res.on('end', () => {
        pedidos++; tiempos.push(performance.now() - t);
        if (res.statusCode >= 400) return falla(`HTTP ${res.statusCode}`);
        ok({ b: Buffer.concat(trozos), gz: res.headers['content-encoding'] === 'gzip' });
      });
      res.on('error', (e) => falla(e.code ?? e.message));
    });
    r.setTimeout(20_000, () => r.destroy(Object.assign(new Error(), { code: 'más de 20 s' })));
    r.on('error', (e) => falla(e.code ?? e.message));
    r.end(cuerpo && JSON.stringify(cuerpo));
  });
}
async function usuario(i) {
  await esperar(Math.random() * 10_000); // van llegando durante 10 segundos
  for (const x of ['', 'estilo.css', 'app.js', 'fuente.js', 'motor/red.js', 'motor/central.js', 'motor/geo.js', 'datos/red.json', 'vendor/leaflet.js']) await pedir(x);
  let v = '';
  while (Date.now() < fin) {
    const r = await pedir(`api/estado${v && `?v=${v}`}`);
    if (r && !v) v = JSON.parse(r.gz ? gunzipSync(r.b) : r.b).v ?? '';
    await esperar(4_500 + Math.random() * 1_000);
  }
}
async function chofer(codigo) {
  for (let i = 0; Date.now() < fin; i++) { await pedir('api/chofer', { codigo, lat: -36.43 - i / 1000, lon: -71.95 }); await esperar(10_000); }
}
await Promise.all([...Array.from({ length: N }, (_, i) => usuario(i)), ...codigos.split(',').filter(Boolean).map(chofer)]);
tiempos.sort((a, b) => a - b);
const p = (x) => `${tiempos[Math.floor(tiempos.length * x)]?.toFixed(0)} ms`;
console.log(`${N} usuarios, ${pedidos} pedidos (${(pedidos / segundos).toFixed(0)} por segundo), ${(bytes / 1e6).toFixed(0)} MB`);
console.log(`respuesta: la mitad en ${p(0.5)}, 95% en ${p(0.95)}, 99% en ${p(0.99)}, la peor ${p(0.99999)}`);
console.log('fallas:', fallas.size ? Object.fromEntries(fallas) : 'ninguna');
process.exit(0);
