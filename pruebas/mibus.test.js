import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Central } from '../web/motor/central.js';
import { distanciaKm, puntoEnKm } from '../web/motor/geo.js';
import { armarRecorrido, minutosHasta, proximasSalidas, relojPrueba, salidasDelDia, ubicar } from '../web/motor/red.js';
import { crearServidor } from '../servidor/index.js';

const red = JSON.parse(readFileSync(new URL('../web/datos/red.json', import.meta.url)));
const T = Date.parse('2026-12-31T23:44:00Z'); // jueves 20:44 en Chile
const SEG = 1000, MIN = 60 * SEG;
const REAL = { numero: '12', patente: 'BC-DF 34', empresa: 'Arle-Bus', recorrido: 'san-fabian', prueba: false };
const nueva = (g) => new Central(red, g, T);
const conBus = (d = REAL) => { const c = nueva(); const id = c.administrar('guardar-bus', d, T); return { c, id, codigo: c.buses.get(id).codigo, r: c.recorrido(d.recorrido) }; };
const en = (r, km) => { const [lat, lon] = puntoEnKm(r.linea, km); return { lat, lon }; };
const publico = (c, id, t) => c.estado(t).buses.find((b) => b.id === id);

test('los datos: todos los recorridos parten en San Carlos, con horas ordenadas', () => {
  for (const r of red.recorridos) {
    const a = armarRecorrido(r, red.localidades);
    assert.equal(a.paradas[0].loc, 'san-carlos');
    assert.ok(a.linea.largo > 4 && a.linea.largo < 90, `${r.id} mide ${a.linea.largo}`);
    for (const t of ['semana', 'sabado', 'domingo']) {
      const h = salidasDelDia(r, t);
      assert.deepEqual(h, [...new Set(h)].sort());
      assert.ok(h.every((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)));
    }
  }
});

test('próximas salidas: hoy, y si no quedan, el próximo día con servicio', () => {
  const r = (id) => red.recorridos.find((x) => x.id === id), tz = red.zonaHoraria;
  assert.deepEqual(proximasSalidas(r('chillan'), T, tz, 2), { enDias: 0, dia: 'Thu', horas: ['20:47', '20:54'] });
  assert.deepEqual(proximasSalidas(r('quinquehua'), T, tz), { enDias: 1, dia: 'Fri', horas: ['14:00', '16:45'] });
  assert.equal(proximasSalidas(r('los-sauces'), T + 86_400_000, tz).dia, 'Mon'); // viernes de noche: no corre el fin de semana
});

test('bus de prueba: avanza a su velocidad, va y vuelve, sin saltos', () => {
  const { c, id, r } = conBus({ ...REAL, patente: '', prueba: true });
  const b = c.buses.get(id);
  let previo = ubicar(b, r, c.sim, T);
  const sentidos = new Set();
  for (let s = 1; s < 4 * 3600; s++) {
    const u = ubicar(b, r, c.sim, T + s * SEG);
    assert.ok(Math.abs(u.km - previo.km) <= r.velocidad / 3600 + 1e-9);
    sentidos.add(u.sentido); previo = u;
  }
  assert.deepEqual([...sentidos].sort(), [-1, 1]);
});

test('cambiar la velocidad de prueba no hace saltar los buses', () => {
  const { c, id, r } = conBus({ ...REAL, patente: '', prueba: true });
  const t = T + 7 * MIN, antes = ubicar(c.buses.get(id), r, c.sim, t).km;
  c.administrar('velocidad', { factor: 30 }, t);
  assert.equal(ubicar(c.buses.get(id), r, c.sim, t).km, antes);
  assert.equal(relojPrueba(c.sim, t + MIN) - relojPrueba(c.sim, t), 30 * MIN);
  assert.throws(() => c.administrar('velocidad', { factor: 1e9 }, t), /no válida/);
});

test('flota de 100 buses: todos en algún recorrido, sin números repetidos, y se borra sin tocar los reales', () => {
  const { c, id } = conBus();
  c.administrar('flota-prueba', { cantidad: 100 }, T);
  const e = c.estado(T);
  assert.equal(e.buses.length, 101);
  assert.equal(new Set(e.buses.map((b) => b.numero)).size, 101);
  assert.equal(new Set(e.buses.map((b) => b.recorrido)).size, red.recorridos.length);
  c.administrar('borrar-pruebas', {}, T);
  assert.deepEqual([...c.buses.keys()], [id]);
});

test('bus real: sin señal, en vivo, reciente y perdido', () => {
  const { c, id, codigo, r } = conBus();
  const u = (t) => ubicar(publico(c, id, t), r, c.sim, t);
  assert.equal(u(T).nivel, 'sin-senal');
  c.posicionChofer({ codigo: codigo.toLowerCase(), ...en(r, 5) }, T);
  c.posicionChofer({ codigo, ...en(r, 5.4) }, T + 40 * SEG);
  assert.equal(u(T + 60 * SEG).nivel, 'vivo');
  assert.equal(u(T + 60 * SEG).sentido, 1);
  assert.equal(u(T + 5 * MIN).nivel, 'reciente');
  assert.equal(u(T + 25 * MIN).nivel, 'sin-senal');
  const cach = r.paradas.find((p) => p.loc === 'cachapoal');
  assert.ok(Math.abs(minutosHasta(r, u(T + 60 * SEG), cach.km) - (cach.km - 5.4) / 40 * 60 - r.paradas.filter((p) => p.km > 5.45 && p.km < cach.km - 0.05).length * 40 / 60) < 0.1);
  assert.equal(minutosHasta(r, u(T + 60 * SEG), 0), null, 'ya pasó San Carlos');
});

test('el temblor del GPS no da vuelta el bus; volver de verdad sí', () => {
  const { c, id, codigo, r } = conBus();
  [5, 5.3, 5.25, 5.28, 5.2].forEach((km, i) => c.posicionChofer({ codigo, ...en(r, km) }, T + i * 30 * SEG));
  assert.equal(publico(c, id, T).posicion.sentido, 1);
  c.posicionChofer({ codigo, ...en(r, 4.9) }, T + 200 * SEG);
  assert.equal(publico(c, id, T).posicion.sentido, -1);
});

test('GPS: rechaza códigos malos, saltos imposibles y marca fuera de ruta', () => {
  const { c, id, codigo, r } = conBus();
  assert.throws(() => c.posicionChofer({ codigo: 'AAAA-AAAA', ...en(r, 5) }, T), /código/);
  assert.throws(() => c.posicionChofer({ codigo: '', ...en(r, 5) }, T), /código/);
  assert.throws(() => c.posicionChofer({ codigo, lat: 'x', lon: 1 }, T), /no válida/);
  c.posicionChofer({ codigo, ...en(r, 5) }, T);
  assert.throws(() => c.posicionChofer({ codigo, ...en(r, 25) }, T + MIN), /saltó/);
  c.posicionChofer({ codigo, lat: -36.6066, lon: -72.1034 }, T + 60 * MIN);
  assert.equal(publico(c, id, T).posicion.fuera, true);
});

test('pasajeros: ayudan si no hay chofer, y no pisan al chofer', () => {
  const { c, id, codigo, r } = conBus();
  const [A, B, C] = ['sesion-aa', 'sesion-bb', 'sesion-cc'];
  c.posicionPasajero({ bus: id, ...en(r, 6) }, A, T);
  c.posicionPasajero({ bus: id, ...en(r, 6.1) }, B, T);
  c.posicionPasajero({ bus: id, ...en(r, 20) }, C, T); // uno miente
  const p = publico(c, id, T).posicion;
  assert.equal(p.fuente, 'pasajeros');
  assert.ok(Math.abs(p.km - 6.1) < 0.01);
  c.posicionChofer({ codigo, ...en(r, 6.3) }, T + 30 * SEG);
  c.posicionPasajero({ bus: id, ...en(r, 5) }, A, T + 40 * SEG);
  assert.equal(publico(c, id, T).posicion.fuente, 'chofer');
  assert.throws(() => c.posicionPasajero({ bus: id, lat: -36.6, lon: -72.1 }, A, T), /lejos/);
});

test('ingreso de buses: valida y no filtra códigos', () => {
  const { c, id, codigo } = conBus();
  assert.equal(c.buses.get(id).patente, 'BCDF34');
  assert.throws(() => c.administrar('guardar-bus', REAL, T), /esa patente/);
  assert.throws(() => c.administrar('guardar-bus', { ...REAL, patente: '' }, T), /Patente/);
  assert.throws(() => c.administrar('guardar-bus', { ...REAL, patente: 'ZZZZ11', recorrido: 'nada' }, T), /recorrido/);
  assert.throws(() => c.administrar('constructor', {}, T), /Acción/);
  assert.ok(!JSON.stringify(c.estado(T)).includes(codigo));
  assert.ok(JSON.stringify(c.estado(T, true)).includes(codigo));
  assert.throws(() => c.administrar('guardar-bus', { ...REAL, id, color: 'red;x:1' }, T), /Color/);
  c.administrar('guardar-bus', { ...REAL, id, color: '#FF0000' }, T);
  assert.equal(c.buses.get(id).color, '#ff0000');
  c.administrar('guardar-bus', { ...REAL, id, numero: '99' }, T);
  assert.equal(c.buses.get(id).color, undefined, 'sin color vuelve al del recorrido');
  assert.equal(c.buses.size, 1);
  assert.equal(c.buses.get(id).codigo, codigo, 'editar no cambia el código');
});

test('recorridos de prueba: crear, usar, guardar, recuperar y borrar', () => {
  const c = nueva();
  assert.throws(() => c.administrar('guardar-recorrido', { nombre: 'X', puntos: [{ lat: -36, lon: -72 }] }, T), /2 puntos/);
  const id = c.administrar('guardar-recorrido', { nombre: 'Vuelta al cerro', puntos: [{ lat: -36.42, lon: -71.95, nombre: 'Plaza' }, { lat: -36.4, lon: -71.9 }, { lat: -36.38, lon: -71.88 }] }, T);
  assert.deepEqual(c.recorrido(id).paradas.map((p) => p.nombre), ['Plaza', 'Final']);
  c.administrar('guardar-bus', { ...REAL, patente: '', prueba: true, recorrido: id }, T);
  assert.equal(c.recorrido(id).numero, red.recorridos.length + 1);
  const viejo = JSON.parse(JSON.stringify(c.guardable()));
  delete viejo.recorridos[0].numero;
  assert.equal(nueva(viejo).recorrido(id).numero, red.recorridos.length + 1, 'completa los guardados sin número');
  const d = nueva(JSON.parse(JSON.stringify(c.guardable())));
  assert.equal(d.buses.size, 1);
  assert.ok(d.recorrido(id).linea.largo > 5);
  d.administrar('borrar-recorrido', { id }, T);
  assert.equal(d.buses.size, 0);
  assert.throws(() => d.administrar('borrar-recorrido', { id: 'chillan' }, T), /creados aquí/);
});

test('lo que se publica no lleva códigos de chofer, y se puede volver a cargar', () => {
  const { c, id, codigo } = conBus();
  const pub = JSON.parse(JSON.stringify(c.publicable()));
  assert.ok(!JSON.stringify(pub).includes(codigo));
  const d = nueva(pub);
  assert.equal(d.buses.get(id).numero, '12');
  assert.match(d.buses.get(id).codigo, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});

test('flota.json publicada: carga, sin códigos y con recorridos que existen', () => {
  const flota = JSON.parse(readFileSync(new URL('../web/datos/flota.json', import.meta.url)));
  assert.ok(!Number.isNaN(Date.parse(flota.publicado)));
  assert.ok(!JSON.stringify(flota).includes('codigo'));
  const c = nueva(flota);
  for (const b of c.buses.values()) assert.ok(c.recorrido(b.recorrido), `bus ${b.numero}`);
});

test('avisos: se juntan, se confirman, vencen y no filtran sesiones', () => {
  const c = nueva(), lugar = { tipo: 'taco', lat: -36.45, lon: -71.8 };
  const id = c.avisar(lugar, 'sesion-aa', T);
  assert.equal(c.avisar({ ...lugar, lat: -36.451 }, 'sesion-bb', T), id);
  assert.equal(c.estado(T).avisos[0].confirman, 2);
  assert.ok(!JSON.stringify(c.estado(T)).includes('sesion-'));
  assert.equal(c.estado(T + 46 * MIN).avisos.length, 0);
});

test('API de punta a punta, y los buses sobreviven a un reinicio', async (ctx) => {
  const archivo = join(mkdtempSync(join(tmpdir(), 'mibus-')), 'x/datos.json');
  const abrir = async () => {
    const s = await crearServidor({ claveAdmin: 'secreta', archivo, reloj: () => T, limitePorMin: 8 });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    ctx.after(() => s.close());
    return `http://127.0.0.1:${s.address().port}`;
  };
  let url = await abrir();
  const post = (r, x, clave) => fetch(url + r, { method: 'POST', headers: clave ? { authorization: `Bearer ${clave}` } : {}, body: typeof x === 'string' ? x : JSON.stringify(x) });
  assert.equal((await post('/api/admin', { accion: 'flota-prueba', cantidad: 5 })).status, 401);
  assert.equal((await post('/api/admin', { accion: 'flota-prueba', cantidad: 5 }, 'mala')).status, 401);
  assert.equal((await fetch(`${url}/api/admin`)).status, 401);
  const { id } = await (await post('/api/admin', { accion: 'guardar-bus', ...REAL }, 'secreta')).json();
  const admin = await (await fetch(`${url}/api/admin`, { headers: { authorization: 'Bearer secreta' } })).json();
  const { codigo } = admin.buses[0];
  assert.ok(distanciaKm([0, 0], [0, 1]) > 111);
  assert.equal((await post('/api/chofer', { codigo, lat: -36.43, lon: -71.9 })).status, 200);
  assert.equal((await (await fetch(`${url}/api/estado`)).json()).buses[0].posicion.fuente, 'chofer');
  assert.equal((await post('/api/ocupacion', { bus: id, valor: 'lleno' })).status, 200);
  assert.equal((await post('/api/avisos', '{mal')).status, 400);
  assert.equal((await post('/api/avisos', 'x'.repeat(9000))).status, 413);
  for (let i = 0; i < 5; i++) await post('/api/avisos', {});
  assert.equal((await post('/api/avisos', {})).status, 429);
  assert.equal((await fetch(`${url}/`)).status, 200);
  assert.match(await (await fetch(`${url}/central`)).text(), /MiBus Central/);
  assert.equal((await fetch(`${url}/..%2fservidor%2findex.js`)).status, 404);
  assert.equal((await fetch(`${url}/%E0%A4%A`)).status, 400);
  url = await abrir();
  assert.equal((await (await fetch(`${url}/api/estado`)).json()).buses[0].numero, '12');
});

/* ---- Seguridad: cada prueba nació de un ataque que alguna vez funcionó ---- */

test('un pasajero falso no bloquea al chofer, y un GPS que partió mal se recupera', () => {
  const { c, id, codigo, r } = conBus();
  c.posicionPasajero({ bus: id, ...en(r, 40) }, 'atacante', T);
  c.posicionChofer({ codigo, ...en(r, 2) }, T + 5 * SEG);
  assert.equal(publico(c, id, T).posicion.fuente, 'chofer');
  const otro = (km, s) => c.posicionChofer({ codigo, ...en(r, km) }, T + s * SEG);
  assert.throws(() => otro(20, 15), /saltó/); // una señal loca no mueve el bus
  otro(2.1, 25);
  assert.throws(() => otro(20, 35), /saltó/);
  assert.throws(() => otro(20.1, 45), /saltó/);
  otro(20.2, 55); // tres seguidas que calzan: el error era la posición anterior
  assert.ok(Math.abs(publico(c, id, T).posicion.km - 20.2) < 0.05);
});

test('avisos: solo en la zona, con tope por persona, y una inundación no tapa los confirmados', () => {
  const c = nueva(), a = (i, quien) => c.avisar({ tipo: 'taco', lat: -36.50 + (i % 20) * 0.0095, lon: -71.95 + Math.floor(i / 20) * 0.0115 }, quien, T + i);
  assert.throws(() => c.avisar({ tipo: 'taco', lat: 10, lon: 10 }, 'sesion-aa', T), /lejos/);
  const bueno = c.avisar({ tipo: 'corte', lat: -36.5566, lon: -71.55 }, 'vecino-1', T);
  c.votar(bueno, true, 'vecino-2', T);
  for (let i = 0; i < 10; i++) a(i, 'insistente');
  assert.throws(() => a(10, 'insistente'), /muchos avisos/);
  for (let i = 10; i < 260; i++) a(i, `persona-${i}`);
  const { avisos } = c.estado(T + 300);
  assert.equal(avisos.length, 200);
  assert.ok(avisos.some((x) => x.id === bueno));
  assert.ok(!JSON.stringify(avisos).includes('persona-'));
});

test('datos malformados: siempre un mensaje claro, nunca un error interno', () => {
  const { c, id } = conBus(), raros = [{ toString: 1 }, [], {}, null, Infinity, '\0', [['chillan']], '__proto__', true];
  const permitido = (f) => { try { f(); } catch (e) { assert.equal(e.constructor.name, 'ErrorUso', e.stack); } };
  for (const x of raros) {
    permitido(() => c.posicionChofer({ codigo: x, lat: x, lon: x }, T));
    permitido(() => c.posicionPasajero({ bus: id, lat: x, lon: x }, x, T));
    permitido(() => c.avisar({ tipo: x, lat: -36.4, lon: -71.9 }, 'sesion-aa', T));
    permitido(() => c.votar(x, x, x, T));
    permitido(() => c.administrar(x, {}, T));
    for (const k of ['numero', 'patente', 'empresa', 'recorrido', 'color', 'id']) permitido(() => c.administrar('guardar-bus', { ...REAL, [k]: x }, T));
    for (const k of ['nombre', 'puntos', 'trazo']) permitido(() => c.administrar('guardar-recorrido', { nombre: 'a', puntos: [x, x], [k]: x }, T));
  }
});

test('servidor: clave bloqueada tras fallar, votos por IP, respuesta corta, compresión y respaldo', async (ctx) => {
  const archivo = join(mkdtempSync(join(tmpdir(), 'mibus-')), 'datos.json');
  const abrir = async () => {
    const s = await crearServidor({ claveAdmin: 'secreta', archivo, trasProxy: true });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    ctx.after(() => s.close());
    return `http://127.0.0.1:${s.address().port}`;
  };
  let url = await abrir();
  const post = (r, x, ip, clave) => fetch(url + r, { method: 'POST', headers: { 'x-forwarded-for': ip, ...(clave ? { authorization: `Bearer ${clave}` } : {}) }, body: JSON.stringify(x) });
  for (let i = 0; i < 10; i++) assert.equal((await post('/api/admin', {}, '1.1.1.1', `mala${i}`)).status, 401);
  assert.equal((await post('/api/admin', { accion: 'borrar-pruebas' }, '1.1.1.1', 'secreta')).status, 429);
  assert.equal((await post('/api/admin', { accion: 'guardar-bus', ...REAL }, '2.2.2.2', 'secreta')).status, 200);
  await post('/api/admin', { accion: 'flota-prueba', cantidad: 50 }, '2.2.2.2', 'secreta');

  const pedir = async (v = '') => (await fetch(`${url}/api/estado?v=${v}`)).json();
  const { id } = await (await post('/api/avisos', { tipo: 'taco', lat: -36.45, lon: -71.8, sesion: 'x' }, '3.3.3.3')).json();
  for (const s of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']) await post('/api/votos', { id, vigente: false, sesion: s }, '2001:db8:1:2::9');
  const todo = await pedir();
  assert.equal(todo.avisos.length, 1);
  const corta = await pedir(todo.v);
  assert.equal(corta.buses, undefined);
  assert.ok(JSON.stringify(corta).length < 400);
  await post('/api/votos', { id, vigente: false }, '4.4.4.4');
  await post('/api/votos', { id, vigente: false }, '5.5.5.5');
  assert.equal((await pedir(todo.v)).avisos.length, 0);

  const app = await fetch(`${url}/app.js`, { headers: { 'accept-encoding': 'gzip, br' } });
  assert.equal(app.headers.get('content-encoding'), 'br');
  assert.equal((await fetch(`${url}/app.js`, { headers: { 'if-none-match': app.headers.get('etag') } })).status, 304);
  assert.match((await fetch(`${url}/`)).headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await (await fetch(`${url}/api/salud`)).json()).ok, true);

  writeFileSync(archivo, '{"bus'); // se cortó la luz a medio guardar
  url = await abrir();
  assert.ok((await pedir()).buses.length >= 1);
});
