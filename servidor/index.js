// Servidor de MiBus: entrega la web y la API. Solo usa módulos de Node (22 o superior).
import { createServer } from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Central, ErrorUso } from '../web/motor/central.js';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const huella = (x) => createHash('sha256').update(x).digest();
class ErrorHttp extends Error { constructor(codigo, msg) { super(msg); this.codigo = codigo; } }

async function cuerpo(req, max) {
  let txt = '';
  for await (const trozo of req) {
    txt += trozo;
    if (txt.length > max) throw new ErrorHttp(413, 'Mensaje demasiado grande.');
  }
  try {
    const x = JSON.parse(txt);
    if (x && typeof x === 'object' && !Array.isArray(x)) return x;
  } catch { /* cae al error de abajo */ }
  throw new ErrorHttp(400, 'JSON no válido.');
}

/** archivo: dónde guardar buses y recorridos (null = no guardar). */
export async function crearServidor({ claveAdmin, archivo = null, reloj = Date.now, limitePorMin = 60, trasProxy = false }) {
  if (!claveAdmin) throw new Error('Falta la clave de administración.');
  const red = JSON.parse(await readFile(join(WEB, 'datos/red.json'), 'utf8'));
  let guardado = null;
  if (archivo) {
    try { guardado = JSON.parse(await readFile(archivo, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw new Error(`No se pudo leer ${archivo}: ${e.message}`); }
  }
  const central = new Central(red, guardado, reloj());
  const clave = huella(claveAdmin);
  let cola = Promise.resolve();
  const guardar = () => {
    if (!archivo) return Promise.resolve();
    const txt = JSON.stringify(central.guardable());
    return (cola = cola.catch(() => {}).then(async () => { // en orden y sin dejar un archivo a medias
      await mkdir(dirname(archivo), { recursive: true });
      await writeFile(`${archivo}.tmp`, txt, { mode: 0o600 });
      await rename(`${archivo}.tmp`, archivo);
    }));
  };

  let uso = new Map(), ventana = 0;
  const limitar = (req, grupo, max) => {
    const m = Math.floor(Date.now() / 60_000);
    if (m !== ventana) { ventana = m; uso = new Map(); }
    // X-Forwarded-For lo puede inventar cualquiera: solo se usa detrás de un proxy propio.
    const ip = (trasProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
    const n = (uso.get(`${grupo} ${ip}`) ?? 0) + 1;
    uso.set(`${grupo} ${ip}`, n);
    if (n > max) throw new ErrorHttp(429, 'Demasiados envíos seguidos. Espera un minuto.');
  };

  async function api(req, ruta) {
    const ahora = reloj();
    if (ruta.startsWith('/api/admin')) {
      const dada = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      let texto = dada; // la web la envía codificada, para que acepte tildes y ñ
      try { texto = decodeURIComponent(dada); } catch { /* venía sin codificar */ }
      if (![dada, texto].some((x) => timingSafeEqual(huella(x), clave))) { limitar(req, 'clave', 10); throw new ErrorHttp(401, 'Clave de administración incorrecta.'); }
      if (req.method === 'GET' && ruta === '/api/admin') return central.estado(ahora, true);
      if (req.method !== 'POST' || ruta !== '/api/admin') throw new ErrorHttp(404, 'No existe.');
      const { accion, ...d } = await cuerpo(req, 300_000);
      const id = central.administrar(accion, d, ahora);
      await guardar();
      return { ok: true, id };
    }
    if (req.method === 'GET') {
      if (ruta === '/api/estado') return central.estado(ahora);
      throw new ErrorHttp(404, 'No existe.');
    }
    if (req.method !== 'POST') throw new ErrorHttp(405, 'Método no permitido.');
    limitar(req, 'envio', limitePorMin);
    const a = await cuerpo(req, 4096);
    if (ruta === '/api/chofer') return { ok: true, ...central.posicionChofer(a, ahora) };
    if (ruta === '/api/abordo') { central.posicionPasajero(a, a.sesion, ahora); return { ok: true }; }
    if (ruta === '/api/ocupacion') { central.avisarOcupacion(a, ahora); return { ok: true }; }
    if (ruta === '/api/avisos') return { ok: true, id: central.avisar(a, a.sesion, ahora) };
    if (ruta === '/api/votos') { central.votar(a.id, a.vigente, a.sesion, ahora); return { ok: true }; }
    throw new ErrorHttp(404, 'No existe.');
  }

  async function estatico(ruta) {
    const f = normalize(join(WEB, ruta.endsWith('/') ? `${ruta}index.html` : ruta));
    if (!f.startsWith(WEB + sep)) throw new ErrorHttp(404, 'No existe.');
    try { return { datos: await readFile(f), tipo: TIPOS[extname(f)] ?? 'application/octet-stream' }; }
    catch { throw new ErrorHttp(404, 'No existe.'); }
  }

  return createServer(async (req, res) => {
    const json = (codigo, x) => {
      res.writeHead(codigo, { 'content-type': TIPOS['.json'], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(x));
    };
    try {
      let ruta;
      try { ruta = decodeURIComponent(req.url.split('?')[0]); } catch { throw new ErrorHttp(400, 'Dirección no válida.'); }
      if (ruta.includes('\0')) throw new ErrorHttp(400, 'Dirección no válida.');
      if (ruta.startsWith('/api/')) return json(200, await api(req, ruta));
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new ErrorHttp(405, 'Método no permitido.');
      if (ruta === '/central') { res.writeHead(301, { location: '/central/' }); return res.end(); }
      const { datos, tipo } = await estatico(ruta);
      res.writeHead(200, { 'content-type': tipo, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' });
      res.end(req.method === 'HEAD' ? undefined : datos);
    } catch (e) {
      if (e instanceof ErrorUso) return json(422, { error: e.message });
      if (e instanceof ErrorHttp) return json(e.codigo, { error: e.message });
      console.error(e);
      json(500, { error: 'Error interno.' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const puerto = Number(process.env.PORT ?? 3000);
  const claveAdmin = process.env.CLAVE_ADMIN || randomBytes(6).toString('hex');
  const s = await crearServidor({
    claveAdmin, archivo: process.env.ARCHIVO_DATOS ?? fileURLToPath(new URL('../datos-locales/mibus.json', import.meta.url)), trasProxy: process.env.TRAS_PROXY === '1',
  });
  s.listen(puerto, () => {
    console.log(`MiBus en http://localhost:${puerto}`);
    if (!process.env.CLAVE_ADMIN) console.log(`Clave de administración para esta vez: ${claveAdmin}  (define CLAVE_ADMIN para fijarla)`);
  });
}
