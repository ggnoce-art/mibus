// Servidor de MiBus: entrega la web y la API. Solo usa módulos de Node (22 o superior).
import { createServer } from 'node:http';
import { mkdir, open, readdir, readFile, rename, stat } from 'node:fs/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Central, ErrorUso } from '../web/motor/central.js';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' https://api.github.com https://router.project-osrm.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";
const comprimir = promisify(gzip), comprimirMas = promisify(brotliCompress);
const huella = (x) => createHash('sha256').update(x).digest();
class ErrorHttp extends Error { constructor(codigo, msg) { super(msg); this.codigo = codigo; } }

async function cuerpo(req, max) {
  const grande = () => new ErrorHttp(413, 'Mensaje demasiado grande.');
  if (Number(req.headers['content-length']) > max) throw grande();
  const trozos = [];
  let n = 0;
  for await (const t of req) {
    if ((n += t.length) > max) throw grande();
    trozos.push(t);
  }
  try {
    const x = JSON.parse(Buffer.concat(trozos).toString('utf8')); // se junta antes de leer: una ñ puede llegar partida
    if (x && typeof x === 'object' && !Array.isArray(x)) return x;
  } catch { /* cae al error de abajo */ }
  throw new ErrorHttp(400, 'JSON no válido.');
}

/** Lee los datos guardados; si el archivo está dañado, usa el respaldo. */
async function recuperar(archivo) {
  let dano = null;
  for (const f of [archivo, `${archivo}.bak`]) {
    try {
      const x = JSON.parse(await readFile(f, 'utf8'));
      if (dano) console.error(`${archivo} no se pudo leer (${dano}). Se usó el respaldo.`);
      return x;
    } catch (e) { if (e.code !== 'ENOENT') dano ??= e.message; }
  }
  if (dano) throw new Error(`No se pudo leer ${archivo}: ${dano}`);
  return null;
}

/** IPv6 se agrupa por red: a una sola casa le tocan millones de direcciones. */
function normalizarIp(ip = '') {
  const v4 = ip.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4) return v4[1];
  const [a, b] = ip.slice(0, 45).split('::').map((x) => x.split(':').filter(Boolean));
  return (b ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a).slice(0, 4).join(':');
}

/** archivo: dónde guardar buses y recorridos (null = no guardar). */
export async function crearServidor({ claveAdmin, archivo = null, reloj = Date.now, limitePorMin = 60, trasProxy = false }) {
  if (!claveAdmin) throw new Error('Falta la clave de administración.');
  const red = JSON.parse(await readFile(join(WEB, 'datos/red.json'), 'utf8'));
  const guardado = archivo ? await recuperar(archivo) : null;
  const central = new Central(red, guardado, reloj());
  const clave = huella(claveAdmin);
  let cola = Promise.resolve();
  const guardar = () => {
    if (!archivo) return Promise.resolve();
    const txt = JSON.stringify(central.guardable());
    return (cola = cola.catch(() => {}).then(async () => { // en orden y sin dejar un archivo a medias
      await mkdir(dirname(archivo), { recursive: true });
      const f = await open(`${archivo}.tmp`, 'w', 0o600);
      try { await f.writeFile(txt); await f.sync(); } finally { await f.close(); } // en el disco de verdad, por si se corta la luz
      await rename(archivo, `${archivo}.bak`).catch((e) => { if (e.code !== 'ENOENT') throw e; });
      await rename(`${archivo}.tmp`, archivo);
    }));
  };

  // X-Forwarded-For lo puede inventar cualquiera: solo se usa detrás de un proxy propio.
  // Lo normal es que el proxy agregue la IP al final. Algunos, como Render, la ponen primero.
  const ipDe = (req) => normalizarIp((trasProxy && req.headers['x-forwarded-for']?.split(',').at(trasProxy === 'primero' ? 0 : -1).trim()) || req.socket.remoteAddress);
  // Quién avisa o vota: una huella de la IP que cambia en cada inicio. Así nadie vota dos veces inventando sesiones.
  const sal = randomBytes(16);
  const quien = (req) => createHmac('sha256', sal).update(ipDe(req)).digest('hex').slice(0, 24);

  let uso = new Map(), ventana = 0;
  const contar = (clave, max, sumar = 1) => {
    const m = Math.floor(Date.now() / 60_000);
    if (m !== ventana || uso.size > 100_000) { ventana = m; uso = new Map(); }
    const n = (uso.get(clave) ?? 0) + sumar;
    if (sumar) uso.set(clave, n);
    if (n > max) throw new ErrorHttp(429, 'Demasiados envíos seguidos. Espera un minuto.');
  };

  // Todos reciben la misma respuesta, así que se arma una vez por segundo y no una por persona.
  const arranque = randomBytes(4).toString('hex'), copias = new Map();
  const version = () => `${arranque}-${central.version}`;
  function estado(v) {
    const igual = v === version(), ahora = Date.now();
    let c = copias.get(igual);
    if (!c || ahora - c.t >= 1000) {
      const txt = Buffer.from(JSON.stringify({ v: version(), ...(igual ? central.vivo(reloj()) : central.estado(reloj())) }));
      c = { t: ahora, txt, gz: comprimir(txt, { level: 5 }) };
      copias.set(igual, c);
    }
    return c;
  }

  async function api(req, ruta) {
    const ahora = reloj();
    if (ruta.startsWith('/api/admin')) {
      const dada = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      let texto = dada; // la web la envía codificada, para que acepte tildes y ñ
      try { texto = decodeURIComponent(dada); } catch { /* venía sin codificar */ }
      const intentos = `clave ${ipDe(req)}`;
      contar(intentos, 9, 0); // pasado el límite no se prueba ni la correcta, o se podría seguir adivinando
      if (![dada, texto].some((x) => timingSafeEqual(huella(x), clave))) { contar(intentos, 10); throw new ErrorHttp(401, 'Clave de administración incorrecta.'); }
      if (req.method === 'GET' && ruta === '/api/admin') return central.estado(ahora, true);
      if (req.method !== 'POST' || ruta !== '/api/admin') throw new ErrorHttp(404, 'No existe.');
      const { accion, ...d } = await cuerpo(req, 300_000);
      const id = central.administrar(accion, d, ahora);
      copias.clear();
      await guardar();
      return { ok: true, id };
    }
    if (req.method === 'GET') {
      if (ruta === '/api/salud') return { ok: true, buses: central.buses.size };
      throw new ErrorHttp(404, 'No existe.');
    }
    if (req.method !== 'POST') throw new ErrorHttp(405, 'Método no permitido.');
    if (ruta === '/api/chofer') {
      // Muchos teléfonos comparten la IP de su compañía: se limita por bus, y por IP solo los códigos malos.
      const a = await cuerpo(req, 4096), malos = `codigo ${ipDe(req)}`;
      contar(malos, 29, 0);
      try {
        const bus = central.busDeCodigo(a.codigo);
        contar(`bus ${bus.id}`, 30);
      } catch (e) { if (e instanceof ErrorUso) contar(malos, 30); throw e; }
      return { ok: true, ...central.posicionChofer(a, ahora) };
    }
    contar(`envio ${ipDe(req)}`, limitePorMin);
    const a = await cuerpo(req, 4096), yo = quien(req);
    if (ruta === '/api/abordo') { central.posicionPasajero(a, yo, ahora); return { ok: true }; }
    const hecho = (x = {}) => { copias.clear(); return { ok: true, ...x }; }; // quien avisa lo ve al tiro
    if (ruta === '/api/ocupacion') { central.avisarOcupacion(a, ahora); return hecho(); }
    if (ruta === '/api/avisos') return hecho({ id: central.avisar(a, yo, ahora) });
    if (ruta === '/api/votos') { central.votar(a.id, a.vigente, yo, ahora); return hecho(); }
    throw new ErrorHttp(404, 'No existe.');
  }

  // Los archivos quedan en memoria, ya comprimidos. Cada 2 segundos se mira si cambiaron.
  // Si llegan mil pedidos del mismo archivo, se lee y se comprime una sola vez.
  const archivos = new Map();
  async function cargar(f, previo) {
    const info = await stat(f).catch(() => null);
    if (!info?.isFile()) throw new ErrorHttp(404, 'No existe.');
    if (previo?.mtime === info.mtimeMs) return previo;
    const txt = await readFile(f), tipo = TIPOS[extname(f)] ?? 'application/octet-stream', comprime = /^text|json|svg/.test(tipo);
    return {
      txt, tipo, mtime: info.mtimeMs, marca: `"${huella(txt).toString('hex').slice(0, 20)}"`,
      gz: comprime && await comprimir(txt), br: comprime && await comprimirMas(txt, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: txt.length } }),
    };
  }
  function estatico(ruta) {
    const f = normalize(join(WEB, ruta.endsWith('/') ? `${ruta}index.html` : ruta));
    if (!f.startsWith(WEB + sep)) throw new ErrorHttp(404, 'No existe.');
    const x = archivos.get(f);
    if (x && Date.now() - x.visto < 2000) return x.carga;
    const carga = (x ? x.carga.then((previo) => cargar(f, previo)) : cargar(f));
    archivos.set(f, { carga, visto: Date.now() });
    carga.catch(() => archivos.delete(f));
    return carga;
  }
  for (const f of await readdir(WEB, { recursive: true })) await estatico(`/${f}`).catch(() => {}); // listos antes del primer visitante

  const comunes = {
    'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
    ...(trasProxy ? { 'strict-transport-security': 'max-age=15552000' } : {}),
  };
  async function enviar(req, res, { txt, gz, br }, cabeceras) {
    const acepta = req.headers['accept-encoding'] ?? '';
    const [datos, codificacion] = br && /\bbr\b/.test(acepta) ? [br, 'br'] : gz && /\bgzip\b/.test(acepta) ? [await gz, 'gzip'] : [txt];
    res.writeHead(200, { ...comunes, ...cabeceras, vary: 'accept-encoding', 'content-length': datos.length, ...(codificacion && { 'content-encoding': codificacion }) });
    res.end(req.method === 'HEAD' ? undefined : datos);
  }

  const servidor = createServer({ connectionsCheckingInterval: 3_000 }, async (req, res) => {
    const json = (codigo, x) => {
      if (res.headersSent || res.destroyed) return void res.destroy();
      res.writeHead(codigo, { ...comunes, 'content-type': TIPOS['.json'], 'cache-control': 'no-store', ...(codigo === 413 && { connection: 'close' }), ...(codigo === 429 && { 'retry-after': '60' }) });
      res.end(JSON.stringify(x));
    };
    try {
      const [cruda, consulta] = req.url.split('?');
      let ruta;
      try { ruta = decodeURIComponent(cruda); } catch { throw new ErrorHttp(400, 'Dirección no válida.'); }
      if (ruta.includes('\0')) throw new ErrorHttp(400, 'Dirección no válida.');
      if (ruta === '/api/estado' && req.method === 'GET') return await enviar(req, res, estado(new URLSearchParams(consulta).get('v')), { 'content-type': TIPOS['.json'], 'cache-control': 'no-store' });
      if (ruta.startsWith('/api/')) return json(200, await api(req, ruta));
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new ErrorHttp(405, 'Método no permitido.');
      if (ruta === '/central' || ruta === '/telefono') { res.writeHead(301, { location: `${ruta}/` }); return res.end(); }
      const x = await estatico(ruta);
      const cabeceras = { 'content-type': x.tipo, 'cache-control': 'no-cache', etag: x.marca };
      if (x.tipo === TIPOS['.html']) Object.assign(cabeceras, { 'content-security-policy': CSP, 'x-frame-options': 'SAMEORIGIN', 'permissions-policy': 'geolocation=(self), camera=(), microphone=()' });
      if (req.headers['if-none-match'] === x.marca) { res.writeHead(304, { ...comunes, ...cabeceras }); return res.end(); }
      await enviar(req, res, x, cabeceras);
    } catch (e) {
      if (e instanceof ErrorUso) return json(422, { error: e.message });
      if (e instanceof ErrorHttp) return json(e.codigo, { error: e.message });
      if (req.destroyed && !req.complete) return; // se fue a medio camino: no es una falla nuestra
      console.error(e);
      json(500, { error: 'Error interno.' });
    }
  });
  // Nadie ocupa un lugar mandando de a poquito.
  servidor.headersTimeout = 10_000;
  servidor.requestTimeout = 15_000;
  servidor.keepAliveTimeout = 65_000; // más que los proxies habituales, para que no corten ellos
  servidor.timeout = 75_000;
  servidor.maxConnections = 20_000;
  servidor.pendiente = () => cola;
  return servidor;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const puerto = Number(process.env.PORT ?? 3000);
  const claveAdmin = process.env.CLAVE_ADMIN || randomBytes(6).toString('hex');
  if (claveAdmin.length < 10) console.warn('Aviso: CLAVE_ADMIN es corta. Usa 10 caracteres o más si MiBus queda en internet.');
  const s = await crearServidor({
    claveAdmin, archivo: process.env.ARCHIVO_DATOS ?? fileURLToPath(new URL('../datos-locales/mibus.json', import.meta.url)), trasProxy: process.env.TRAS_PROXY === 'primero' ? 'primero' : process.env.TRAS_PROXY === '1',
  });
  s.listen(puerto, () => {
    console.log(`MiBus en http://localhost:${puerto}`);
    if (!process.env.CLAVE_ADMIN) console.log(`Clave de administración para esta vez: ${claveAdmin}  (define CLAVE_ADMIN para fijarla)`);
  });
  // Al reiniciar: termina de guardar y de responder antes de cerrar.
  let cerrando = false;
  for (const aviso of ['SIGTERM', 'SIGINT']) process.on(aviso, async () => {
    if (cerrando) return;
    cerrando = true;
    setTimeout(() => process.exit(0), 5_000).unref();
    const listo = new Promise((ok) => s.close(ok));
    s.closeIdleConnections();
    await Promise.allSettled([s.pendiente(), listo]);
    process.exit(0);
  });
}
