/* global L */
import { crearFuente } from './fuente.js';
import { TIPOS_AVISO } from './motor/central.js';
import { distanciaKm, proyectar, puntoEnKm } from './motor/geo.js';
import { armarRecorrido, colorDe, horaChile, minutosHasta, proximasSalidas, ubicar } from './motor/red.js';

const TESELAS = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'; // si no cargan, queda el mapa esquemático
const CENTRAL = document.body.dataset.modo === 'central'; // la misma app sirve a la página de pasajeros y a la Central
const MIN = 60_000;
const $ = (id) => document.getElementById(id);
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const guardar = (k, x) => { try { localStorage.setItem(k, x); } catch { /* sin almacenamiento */ } };
const guardado = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const LEYENDA = [['l-bus', 'Bus'], ['l-linea', 'Recorrido'], ['l-camino', 'Camino']];
const quieto = matchMedia('(prefers-reduced-motion: reduce)');

// Un bus visto de frente: techo, parabrisas, focos y ruedas.
const BUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M6 2h12a3 3 0 0 1 3 3v13a2 2 0 0 1-1 1.7V21a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-1H8v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-1.3A2 2 0 0 1 3 18V5a3 3 0 0 1 3-3Zm0 4v6h12V6H6Zm.8 8.6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm10.4 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"/></svg>';
const ATRAS = '<svg viewBox="0 0 12 20" aria-hidden="true"><path d="M10 2 2 10l8 8"/></svg>';
const SIGNOS = { taco: 'M4 7h16M4 12h16M4 17h16', accidente: 'M12 4v10M12 19v.5', corte: 'M5 5l14 14M19 5 5 19' };
const rombo = (tipo) => `<span class="rombo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SIGNOS[tipo]}"/></svg></span>`;

const color = (b, r) => b.color ?? (r ? colorDe(r) : '#1450c8');
/** Figura del bus con su color, para listas y títulos. */
const figura = (b) => figuraLinea(recorridos.get(b.recorrido), b);
const figuraLinea = (r, b = {}) => `<span class="bus suelto" style="--bus:${esc(color(b, r))}">${BUS}<b>${esc(r?.numero ?? '')}</b></span>`;

const red = await (await fetch(new URL('datos/red.json', import.meta.url))).json();
const fuente = await crearFuente(red, CENTRAL);
const loc = red.localidades;
const base = red.recorridos.map((r) => armarRecorrido(r, loc));

let estado = { buses: [], recorridos: [], avisos: [], sim: { base: 0, desde: 0, factor: 1 } };
let recorridos = new Map(base.map((r) => [r.id, r]));
/* Un lugar es una localidad ('zemita') o un punto cualquiera del camino ('@-36.43,-71.80'). */
const esPunto = (id) => /^@-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(id ?? '');
const esLugar = (id) => Object.hasOwn(loc, id ?? '') || esPunto(id);
const masCercana = (lat, lon) => Object.entries(loc).reduce((m, [id, p]) => { const d = Math.hypot(p.lat - lat, (p.lon - lon) * 0.8); return d < m.d ? { d, id } : m; }, { d: Infinity }).id;
function lugar(id) {
  if (!esPunto(id)) return loc[id];
  const [lat, lon] = id.slice(1).split(',').map(Number);
  return { lat, lon, nombre: `Camino, cerca de ${loc[masCercana(lat, lon)].nombre}` };
}
let origen = !CENTRAL && esLugar(guardado('mibus-paradero')) ? guardado('mibus-paradero') : red.origen;
let destino = !CENTRAL && esLugar(guardado('mibus-destino')) ? guardado('mibus-destino') : '';
let seccion = 'ver', vista = { tipo: 'lista' }, siguiendo = true, soloLinea = null, compartiendo = null, armadosDe = '', eligiendo = null; // eligiendo: 'origen' | 'destino' en el mapa
// Lo que la persona va abriendo: una línea, más buses, los horarios. Parte todo cerrado.
let linea = null, verTodos = false, verHorarios = false, mostrados = null;
const cerrarFiltros = () => { linea = null; verTodos = verHorarios = false; };

/* ---------- Mapa ---------- */

const mapa = L.map('mapa', { zoomControl: false, minZoom: 8, maxZoom: 18, zoomSnap: 0.5 });
L.control.zoom({ position: 'bottomright', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(mapa);
mapa.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
mapa.attributionControl.addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
mapa.setView([loc[red.origen].lat, loc[red.origen].lon], 11);
let conCalles = false;
L.tileLayer(TESELAS, { maxZoom: 19 }).on('tileload', () => { if (!conCalles) { conCalles = true; $('mapa').classList.add('con-calles'); } }).addTo(mapa);

const lineas = new Map();
const borrador = L.layerGroup().addTo(mapa);
const localidades = Object.entries(loc).map(([id, p]) => {
  const m = L.marker([p.lat, p.lon], { keyboard: false, zIndexOffset: -2000, icon: L.divIcon({ className: '', html: `<span class="ciudad ${id === red.origen ? 'principal' : p.menor ? 'menor' : ''}">${id === red.origen ? `<i class="terminal">${BUS}</i>` : ''}${esc(p.nombre)}</span>`, iconSize: null, iconAnchor: [5, 10] }) }).addTo(mapa);
  m.on('click', () => {
    if (admin.creando) admin.agregarPunto({ lat: p.lat, lon: p.lon, nombre: p.nombre, loc: id });
    else if (!CENTRAL) elegirLugar(id);
  });
  return { id, m };
});
// De cerca se ve cada terminal. De lejos, San Carlos los representa a todos.
const terminales = (CENTRAL ? [] : red.terminales ?? []).filter((t) => t.lat).map((t) => ({ nombre: `Terminal ${t.nombre}`, m: L.marker([t.lat, t.lon], { keyboard: false, zIndexOffset: -1500, title: `Terminal ${t.nombre}, ${t.direccion}`, icon: L.divIcon({ className: '', html: `<span class="ciudad de-terminal"><i class="terminal">${BUS}</i>Terminal ${esc(t.nombre)}</span>`, iconSize: null, iconAnchor: [12, 12] }) }).addTo(mapa).on('click', () => elegirLugar(`t:${t.nombre}`)) }));
const pines = L.layerGroup().addTo(mapa);
const LEJOS = 11.5; // más lejos que esto, al elegir, se ven solo los destinos principales
const medidor = document.createElement('canvas').getContext('2d'), anchos = new Map();
const anchoTexto = (t, grande) => { const k = `${grande} ${t}`; if (!anchos.has(k)) { medidor.font = `${grande ? '700 16px' : '500 13px'} ${getComputedStyle(document.body).fontFamily}`; anchos.set(k, medidor.measureText(t).width + 4); } return anchos.get(k); };
/** Que los nombres no se pisen: va a la derecha del punto, si no cabe a la izquierda, y si no se oculta. */
function acomodarNombres() {
  const z = mapa.getZoom(), cerca = z >= 13, ocupado = [], puntos = [];
  for (const { id, m } of localidades) {
    const el = m.getElement();
    if (!el || el.classList.contains('fuera-de-linea') || (eligiendo && z < LEJOS && loc[id].menor)) continue;
    const p = mapa.project(m.getLatLng(), z), principal = id === red.origen;
    const nivel = principal ? 0 : id === origen || id === destino ? 1 : loc[id].menor ? 3 : 2;
    puntos.push({ el: el.firstElementChild, p, nivel, nombre: loc[id].nombre, r: eligiendo || principal ? 12 : 7, mudo: !principal && (z < 9.5 || (loc[id].menor && z < 11.5)) });
  }
  if (cerca && !CENTRAL) for (const { m, nombre } of terminales) puntos.push({ el: m.getElement().firstElementChild, p: mapa.project(m.getLatLng(), z), nivel: 2, nombre, r: 14 });
  for (const q of puntos) ocupado.push({ de: q, x1: q.p.x - q.r, x2: q.p.x + q.r, y1: q.p.y - q.r, y2: q.p.y + q.r });
  const libre = (c, de) => ocupado.every((o) => o.de === de || c.x1 > o.x2 || c.x2 < o.x1 || c.y1 > o.y2 || c.y2 < o.y1);
  for (const q of puntos.sort((a, b) => a.nivel - b.nivel)) {
    if (q.mudo) { q.el.classList.remove('izq', 'sin-nombre'); continue; }
    const w = anchoTexto(q.nombre, q.nivel === 0), y = { y1: q.p.y - 9, y2: q.p.y + 9 }, s = q.r + 3;
    const der = { x1: q.p.x + s, x2: q.p.x + s + w + 6, ...y }, izq = { x1: q.p.x - s - w - 6, x2: q.p.x - s, ...y };
    const donde = libre(der, q) ? der : libre(izq, q) ? izq : q.nivel < 2 ? der : null;
    q.el.classList.toggle('izq', donde === izq); q.el.classList.toggle('sin-nombre', !donde);
    if (donde) ocupado.push(donde);
  }
}
const nivelZoom = () => {
  const z = mapa.getZoom();
  $('mapa').classList.toggle('medio', z < 11.5);
  $('mapa').classList.toggle('muy-lejos', z < 9.5);
  $('mapa').classList.toggle('cerca', z >= 13);
  if (eligiendo) ayudar();
  acomodarNombres();
};
mapa.on('zoomend', nivelZoom); nivelZoom();
mapa.on('click', (ev) => { if (admin.creando) admin.agregarPunto({ lat: +ev.latlng.lat.toFixed(5), lon: +ev.latlng.lng.toFixed(5) }); else if (eligiendo || (!CENTRAL && vista.tipo === 'lista')) tocarMapa(ev.latlng); });
mapa.on('dragstart', () => { if (vista.tipo === 'bus') { siguiendo = false; botonSeguir(); } });

/* El panel tapa parte del mapa: abajo en el teléfono, a la izquierda en pantallas anchas. */
const ancha = matchMedia('(min-width: 900px)');
const panel = $('panel');
const alturas = () => ({ baja: 148, media: Math.round(innerHeight * 0.54), alta: innerHeight - 64, ...(eligiendo ? { baja: 236 } : {}) });
const tapado = () => (ancha.matches ? { x: panel.getBoundingClientRect().right, y: 0 } : { x: 0, y: Math.min(alturas()[panel.dataset.hoja], alturas().media) });
function ponerHoja(n) {
  panel.dataset.hoja = n;
  panel.style.height = ancha.matches ? '' : `${alturas()[n]}px`;
  document.documentElement.style.setProperty('--tapado', `${tapado().y}px`);
}
function encuadrar(puntos) {
  const t = tapado();
  mapa.fitBounds(L.latLngBounds(puntos), { paddingTopLeft: [t.x + 36, 64], paddingBottomRight: [64, t.y + 28], maxZoom: 14, animate: false });
}
/** Deja un punto al centro de la parte del mapa que se ve. */
function centrar(lat, lon, z = mapa.getZoom()) {
  const t = tapado();
  mapa.setView(mapa.unproject(mapa.project([lat, lon], z).add([-t.x / 2, t.y / 2]), z), z, { animate: false });
}

const dibujo = {
  conCalles: () => conCalles,
  mostrar(n) {
    borrador.clearLayers();
    $('mapa').classList.toggle('creando', !!n);
    if (soloLinea) this.todas();
    if (!n) return;
    const pts = n.puntos.map((p) => [p.lat, p.lon]);
    L.polyline(n.trazo ?? pts, { className: 'm-borrador', weight: 6, interactive: false }).addTo(borrador);
    n.puntos.forEach((p, i) => L.marker(pts[i], { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: `<span class="pto ${p.nombre || i === 0 || i === pts.length - 1 ? 'con-parada' : ''}">${i + 1}</span>`, iconSize: [24, 24] }) }).addTo(borrador));
  },
  encuadrar(id) { const r = recorridos.get(id); if (r) { soloLinea = id; mover(); marcarRutas(); encuadrar(r.linea.puntos); this.irAlMapa(); } },
  solo: () => soloLinea,
  todas() { soloLinea = null; mover(); marcarRutas(); },
  irAlMapa() { if (panel.dataset.hoja === 'alta') ponerHoja('media'); },
};

function resaltar(ids, tono = '') { // null = todos por igual
  for (const [id, l] of lineas) {
    const el = l.getElement();
    el?.classList.toggle('activa', !!ids?.has(id));
    if (el) el.style.stroke = ids?.size === 1 && ids.has(id) ? tono : ''; // al mirar un recorrido, su línea toma su color
    el?.classList.toggle('apagada', !!ids && !ids.has(id));
    l.borde.getElement()?.classList.toggle('apagada', !!ids && !ids.has(id));
    if (ids?.has(id)) l.borde.bringToFront();
  }
  for (const [id, l] of lineas) if (ids?.has(id)) l.bringToFront();
}

function armar() {
  const firma = JSON.stringify(estado.recorridos.map((r) => r.id));
  if (firma === armadosDe) return;
  armadosDe = firma;
  kms.clear();
  recorridos = new Map([...base, ...estado.recorridos.map((r) => armarRecorrido(r, loc))].map((r) => [r.id, r]));
  for (const [id, l] of lineas) if (!recorridos.has(id)) { l.borde.remove(); l.remove(); lineas.delete(id); }
  for (const r of recorridos.values()) {
    if (lineas.has(r.id)) continue;
    const borde = L.polyline(r.linea.puntos, { className: 'm-borde', weight: 9, interactive: false }).addTo(mapa).bringToBack(); // separa la línea del camino
    const l = L.polyline(r.linea.puntos, { className: `m-ruta ${r.prueba ? 'de-prueba' : ''}`, weight: 5, interactive: false }).addTo(mapa);
    l.borde = borde;
    lineas.set(r.id, l);
  }
  if (CENTRAL) return;
  if (destino.startsWith('r:') && !recorridos.has(destino.slice(2))) destino = '';
  nombrarViaje();
}

/* ---------- Buses en vivo ---------- */

const marcas = new Map(); // id -> { m, lat, lon, html }
let ubicados = [];

/** Dónde pasa un recorrido por ese lugar: { km, nombre }, o null. Cuenta aunque la localidad no esté entre
    sus paradas: en el campo la micro para donde la hagan parar. */
const kms = new Map();
function paradaEn(r, id) {
  const suya = r.paradas.find((p) => p.loc === id);
  if (suya) return suya;
  const k = `${r.id} ${id}`;
  if (!kms.has(k)) {
    if (kms.size > 500) kms.clear();
    const l = lugar(id), p = proyectar(r.linea, l.lat, l.lon);
    kms.set(k, p.lejos < 0.15 ? { km: p.km, nombre: l.nombre } : null);
  }
  return kms.get(k);
}

/** Kilómetros de origen y destino en un recorrido, si sirve para este viaje. */
/** En San Carlos se puede elegir un terminal: quedan las líneas que salen de ahí. */
const nombresTerminal = (red.terminales ?? []).map((t) => t.nombre);
let terminal = nombresTerminal.includes(guardado('mibus-terminal')) ? guardado('mibus-terminal') : null;
const saleDe = (r) => !terminal || origen !== red.origen || !r.terminales || r.terminales.includes(terminal);

function tramoDe(r) {
  if (linea && r.id !== linea) return null;
  if (destino.startsWith('r:')) return r.id === destino.slice(2) ? { a: 0, b: r.linea.largo, sentido: 0 } : null;
  if (!saleDe(r)) return null;
  const a = paradaEn(r, origen), b = destino ? paradaEn(r, destino) : null;
  if (!a || (destino && !b)) return null;
  return { a: a.km, b: b?.km, sentido: b ? Math.sign(b.km - a.km) : 0 };
}

/** Punta en el borde del bus que muestra hacia dónde va. */
function flecha(r, u) {
  if (!u.sentido || u.fuera || u.km == null) return '';
  const [a, o] = puntoEnKm(r.linea, Math.max(0, u.km - 0.12 * u.sentido)), [b, p] = puntoEnKm(r.linea, Math.min(r.linea.largo, Math.max(0, u.km + 0.12 * u.sentido)));
  const x = (p - o) * Math.cos(a * Math.PI / 180), y = b - a;
  if (!x && !y) return '';
  const giro = Math.round(Math.atan2(x, y) * 180 / Math.PI / 15) * 15, g = giro * Math.PI / 180, dx = Math.sin(g), dy = -Math.cos(g); // de 15 en 15 grados
  const t = Math.min(2 / Math.abs(dx || 1e-9), 1 / Math.abs(dy || 1e-9)); // el bus mide el doble de ancho que de alto
  return `<i class="flecha" style="left:${Math.round(50 + dx * t * 25)}%;top:${Math.round(50 + dy * t * 50)}%;--giro:${giro}deg"></i>`;
}

/* El GPS de un bus real llega cada 5 segundos. Entre una señal y otra se supone que sigue por su camino
   a la velocidad que traía. Nunca más de 20 segundos: si deja de transmitir, se queda donde avisó. */
const ADELANTO_SEG = 20, rastros = new Map(); // bus -> { t, km, v (km/h) }
function anticipar(b, r, u) {
  if (b.prueba || u.nivel !== 'vivo' || u.fuera || u.km == null) return u;
  let x = rastros.get(b.id);
  if (!x || x.t !== u.t) {
    const horas = x ? (u.t - x.t) / 3_600_000 : 0, avance = x ? Math.abs(u.km - x.km) : 0;
    const medida = horas > 0 && horas < 1 / 30 ? Math.min(90, avance < 0.015 ? 0 : avance / horas) : 0;
    rastros.set(b.id, x = { t: u.t, km: u.km, v: medida && x?.v ? (medida * 2 + x.v) / 3 : medida });
  }
  if (!u.sentido || !x.v) return u;
  const km = Math.max(0, Math.min(r.linea.largo, u.km + u.sentido * x.v * Math.min(ADELANTO_SEG, u.edad) / 3600));
  const [a, o] = puntoEnKm(r.linea, u.km), [c, d] = puntoEnKm(r.linea, km);
  return { ...u, km, lat: u.lat + c - a, lon: u.lon + d - o };
}
const dondeVa = (b, r, ahora) => anticipar(b, r, ubicar(b, r, estado.sim, ahora));

function mover() { // decide qué buses se ven y cómo; corre 4 veces por segundo
  const ahora = fuente.ahora();
  ubicados = [];
  const vistos = new Set(), visibles = lineasVisibles();
  for (const b of estado.buses) {
    const r = recorridos.get(b.recorrido);
    if (!r) continue;
    const u = dondeVa(b, r, ahora);
    ubicados.push({ b, r, u });
    if (eligiendo) continue; // al elegir paradero el mapa va sin buses
    if (u.nivel === 'sin-senal' || (visibles && !visibles.has(r.id))) continue;
    if (seccion === 'ver' && vista.tipo === 'lista' && mostrados && !mostrados.has(b.id)) continue; // en el mapa, los mismos de la lista
    vistos.add(b.id);
    const elegido = vista.tipo === 'bus' && vista.id === b.id;
    const html = `<span style="--bus:${esc(color(b, r))}" class="bus ${u.nivel} ${elegido ? 'elegido' : ''}">${BUS}<b>${esc(r.numero)}</b>${flecha(r, u)}</span>`;
    let x = marcas.get(b.id);
    if (!x) {
      const m = L.marker([u.lat, u.lon], { title: `Línea ${r.numero}, ${r.nombre}`, alt: `Línea ${r.numero}, ${r.nombre}`, icon: icono(html), keyboard: false }).addTo(mapa)
        .on('click', (ev) => { if (admin.creando) admin.agregarPunto({ lat: +ev.latlng.lat.toFixed(5), lon: +ev.latlng.lng.toFixed(5) }); else verBus(b.id); });
      marcas.set(b.id, x = { m, lat: u.lat, lon: u.lon, html });
    }
    x.b = b; x.r = r;
    if (x.html !== html) { x.html = html; x.m.setIcon(icono(html)); x.m.setZIndexOffset(elegido ? 3000 : u.nivel === 'vivo' ? 1000 : 0); }
    x.m.setLatLng([x.lat, x.lon]);
  }
  for (const [id, x] of marcas) if (!vistos.has(id)) { x.m.remove(); marcas.delete(id); }
}
const icono = (html) => L.divIcon({ className: '', html, iconSize: [0, 0] });

/** Desliza los buses visibles en cada cuadro, sin redondear a píxeles enteros, para que no avancen a saltos. */
function deslizar(seg) {
  if (mapa._animatingZoom) return;
  const ahora = fuente.ahora(), esquina = mapa.getPixelOrigin();
  for (const x of marcas.values()) {
    const u = dondeVa(x.b, x.r, ahora);
    if (u.lat == null) continue;
    const f = x.b.prueba || quieto.matches ? 1 : 1 - Math.exp(-seg / 0.7); // una corrección del GPS se nota como un ajuste suave
    x.lat += (u.lat - x.lat) * f; x.lon += (u.lon - x.lon) * f;
    const p = mapa.project([x.lat, x.lon]).subtract(esquina), el = x.m.getElement();
    if (el) el.style.transform = `translate3d(${p.x.toFixed(2)}px,${p.y.toFixed(2)}px,0)`;
  }
}
/** Al seguir un bus, el mapa se desliza con él en vez de saltar. */
function acompanar() {
  const x = vista.tipo === 'bus' && siguiendo && marcas.get(vista.id);
  if (!x || mapa._animatingZoom) return;
  if (quieto.matches) { centrar(x.lat, x.lon); return; }
  const t = tapado(), { x: w, y: h } = mapa.getSize(), p = mapa.latLngToContainerPoint([x.lat, x.lon]);
  const d = [p.x - (t.x + w) / 2, p.y - (h - t.y) / 2], lejos = Math.hypot(...d);
  if (lejos > Math.max(w, h)) centrar(x.lat, x.lon);
  else if (lejos > 12) mapa.panBy(d, { animate: true, duration: 1, easeLinearity: 1, noMoveStart: true });
}

let ultimoCuadro = 0, ultimoMover = 0, ultimoPaso = 0;
function cuadro(t) {
  const calma = quieto.matches ? 1000 : 0;
  if (t - ultimoMover > Math.max(250, calma)) { ultimoMover = t; mover(); }
  if (t - ultimoPaso > 1000) { ultimoPaso = t; acompanar(); }
  if (t - ultimoCuadro >= calma) { deslizar(Math.min(1, (t - ultimoCuadro) / 1000)); ultimoCuadro = t; }
  requestAnimationFrame(cuadro);
}

const marcasAviso = L.layerGroup().addTo(mapa);
function pintarAvisosMapa() {
  marcasAviso.clearLayers();
  for (const a of estado.avisos) L.marker([a.lat, a.lon], { title: `${TIPOS_AVISO[a.tipo]} ${cercaDe(a)}`, alt: `${TIPOS_AVISO[a.tipo]} ${cercaDe(a)}`, zIndexOffset: 2000, icon: L.divIcon({ className: '', html: rombo(a.tipo), iconSize: [30, 30], iconAnchor: [15, 36] }) }).addTo(marcasAviso).on('click', () => abrir({ tipo: 'aviso', id: a.id }));
}

/* ---------- Textos ---------- */

const hace = (seg) => (seg < 60 ? 'recién' : `hace ${Math.round(seg / 60)} min`);
const cercaDe = (a) => {
  return `cerca de ${loc[masCercana(a.lat, a.lon)].nombre}`;
};
const enMin = (m) => (m < 1 ? 'Ahora' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);
function donde(r, u) {
  if (u.nivel === 'sin-senal') return 'Sin señal';
  if (u.fuera) return 'Fuera del recorrido';
  const cerca = r.paradas.find((p) => Math.abs(p.km - u.km) < 0.4);
  if (cerca) return `En ${cerca.nombre}`;
  const i = r.paradas.findIndex((p) => p.km > u.km), a = r.paradas[i - 1], b = r.paradas[i];
  return u.sentido === -1 ? `Entre ${b.nombre} y ${a.nombre}` : `Entre ${a.nombre} y ${b.nombre}`;
}
const punta = (r, u) => (u.sentido === -1 ? r.paradas[0] : r.paradas.at(-1)).nombre;
function senal(b, u) {
  if (u.nivel === 'prueba') return 'Bus de prueba';
  if (u.nivel === 'sin-senal') return u.edad ? `Sin señal desde ${hace(u.edad)}` : 'Todavía no transmite';
  const quien = u.fuente === 'chofer' ? 'GPS del bus' : u.personas === 1 ? '1 pasajero' : `${u.personas} pasajeros`;
  return `${u.nivel === 'vivo' ? 'En vivo' : 'Última señal'}: ${quien}, ${hace(u.edad)}`;
}
const senalHtml = (b, u) => `<span class="nivel ${u.nivel}">${esc(senal(b, u))}</span>`;
const DIAS = { Mon: 'el lunes', Tue: 'el martes', Wed: 'el miércoles', Thu: 'el jueves', Fri: 'el viernes', Sat: 'el sábado', Sun: 'el domingo' };

/* ---------- Panel ---------- */

/** Hacia San Carlos, desde San Carlos o, si no se sabe, el resto. */
const rumbo = ({ r, u }) => (r.paradas[0].loc !== red.origen || !u.sentido ? 'otros' : u.sentido === -1 ? 'hacia' : 'desde');
const GRUPOS = (enTerminal) => (enTerminal ? [['desde', 'Salen de San Carlos'], ['hacia', 'Van llegando'], ['otros', 'Otros buses']] : [['hacia', 'Hacia San Carlos'], ['desde', 'Desde San Carlos'], ['otros', 'Otros buses']]);
const reloj7 = (m) => (m == null ? '' : m < 1 ? '<b class="ya">Ahora</b>' : m < 60 ? `<b>${Math.round(m)}</b> min` : `<b>${Math.floor(m / 60)}</b> h <b>${Math.round(m % 60)}</b>`);

function filaBus(x, i) {
  const { b, r, u, falta } = x, oc = b.ocupacion?.valor;
  const hacia = rumbo(x) === 'hacia' && !destino;
  return `<li><button type="button" class="fila ${i === 0 && falta != null ? 'primera' : ''}" id="v-${esc(b.id)}" data-bus="${esc(b.id)}">
    ${figura(b)}<span class="detalle"><b>${hacia ? `Viene de ${esc(r.paradas.at(-1).nombre)}` : `A ${esc(punta(r, u))}`}</b>
    <small>${esc(donde(r, u))}${oc ? `. ${oc === 'lleno' ? 'Viene lleno' : 'Quedan asientos'}` : ''}</small>${b.prueba ? '' : senalHtml(b, u)}</span>
    <span class="hora">${reloj7(falta)}</span></button></li>`;
}

function salidasHtml(ahora) {
  if (destino.startsWith('r:')) return '';
  const enTerminal = origen === red.origen;
  const filas = base.filter((r) => tramoDe(r)).map((r) => {
    const p = proximasSalidas(r, ahora, red.zonaHoraria);
    if (!p) return '';
    const cuando = p.enDias === 0 ? 'Hoy' : p.enDias === 1 ? 'Mañana' : DIAS[p.dia][0].toUpperCase() + DIAS[p.dia].slice(1);
    return `<li>${figuraLinea(r)}<div><b>${esc(r.nombre)}</b>${destino ? `<small>${esc(r.empresas.join(', '))}</small>` : ''}${enTerminal && r.terminales ? `<small>Terminal ${esc(r.terminales.join(' o '))}</small>` : ''}${destino && r.tambienPasa ? `<small>También por ${esc(r.tambienPasa.join(', '))}</small>` : ''}</div><span class="horas">${p.horas.slice(0, enTerminal ? 3 : 2).join('  ')}<small>${cuando}</small></span></li>`;
  }).join('');
  if (!filas) return '';
  const boton = `<button type="button" class="plano ancho abrir" id="horarios" data-horarios aria-expanded="${verHorarios}">${verHorarios ? 'Ocultar horarios' : 'Ver horarios'}</button>`;
  if (!verHorarios) return boton;
  return `${boton}<h3>${enTerminal ? 'Salidas desde San Carlos' : 'Micros que pasan por aquí'}</h3><ul class="lista salidas">${filas}</ul>
    <p class="nota">${enTerminal ? '' : 'La hora es la de salida desde San Carlos. '}Horarios de la <a href="https://www.sancarlos.cl/pdf/tto-HorarioBuses.pdf" target="_blank" rel="noopener">Municipalidad</a>, sin fecha. Confirma en el terminal, sobre todo en feriados.</p>`;
}

const numeros = (rs) => rs.map((r) => `<i class="numero" style="--bus:${esc(colorDe(r))}">${esc(r.numero)}</i>`).join('');

function pintarLista(ahora) {
  const nombreO = lugar(origen).nombre;
  const sirven = ubicados.flatMap((x) => {
    const t = tramoDe(x.r);
    if (!t || x.u.nivel === 'sin-senal') return [];
    if (t.sentido && x.u.sentido && x.u.sentido !== t.sentido) return [];
    return [{ ...x, falta: destino.startsWith('r:') ? null : minutosHasta(x.r, x.u, t.a), t }];
  });
  // Sin destino, un bus que va llegando a la punta donde estoy también sirve: de ahí sale de nuevo.
  const vienen = sirven.filter((x) => x.falta != null).sort((a, b) => a.falta - b.falta);
  const pasaron = sirven.filter((x) => x.falta == null);
  const vuelven = !destino || destino.startsWith('r:') ? [] : ubicados.flatMap((x) => { // terminan acá y salen de nuevo
    const t = tramoDe(x.r);
    if (!t || !x.u.sentido || x.u.sentido === t.sentido || x.u.nivel === 'sin-senal' || x.r.paradas.at(t.sentido === 1 ? 0 : -1).loc !== origen) return [];
    const falta = minutosHasta(x.r, x.u, t.a);
    return falta == null ? [] : [{ ...x, falta }];
  }).sort((a, b) => a.falta - b.falta);
  const prueba = estado.recorridos.find((r) => `r:${r.id}` === destino);
  const hay = [...recorridos.values()].some((r) => tramoDe(r)), enTerminal = origen === red.origen;
  const sinRumbo = pasaron.filter((x) => !x.b.prueba && !x.u.sentido); // un bus real recién conectado: todavía no se sabe para dónde va
  const lista = prueba ? pasaron : [...(vienen.length ? vienen : vuelven), ...sinRumbo];
  const grupos = prueba ? [[prueba.nombre, lista]] : destino ? [[`Hacia ${lugar(destino).nombre}`, lista]]
    : GRUPOS(enTerminal).map(([id, nombre]) => [nombre, lista.filter((x) => rumbo(x) === id)]).filter(([, l]) => l.length);
  const tope = grupos.length > 1 ? 2 : 4, visibles = grupos.map(([n, l]) => [n, verTodos ? l : l.slice(0, tope)]);
  const quedan = lista.length - visibles.reduce((n, [, l]) => n + l.length, 0);
  mostrados = new Set([...visibles.flatMap(([, l]) => l), ...ubicados.filter((x) => !x.b.prueba && tramoDe(x.r))].map((x) => x.b.id)); // los reales se ven siempre
  return `${filtros()}${!vienen.length && vuelven.length ? `<p class="nota antes">Ninguno va llegando en ese sentido. Estos vienen de vuelta a ${esc(nombreO)} y salen de nuevo.</p>` : ''}
    ${visibles.map(([nombre, l]) => `<h2>${esc(nombre)}</h2>${l.length ? `<ol>${l.map(filaBus).join('')}</ol>` : ''}`).join('') || '<h2>Próximos buses</h2>'}
    ${lista.length ? '' : `<p class="nota">${prueba ? 'Este recorrido no tiene buses.' : hay ? 'Ningún bus con señal viene hacia acá en este momento.' : `No hay un recorrido directo cargado. Prueba con un transbordo en ${esc(loc[red.origen].nombre)}.`}</p>`}
    ${quedan || verTodos ? `<button type="button" class="plano ancho abrir" id="mas" data-mas>${verTodos ? 'Ver menos' : `Ver ${quedan} más`}</button>` : ''}
    ${salidasHtml(ahora)}`;
}
/** Botones para quedarse con una sola línea de las que pasan por aquí. */
function filtros() {
  if (destino.startsWith('r:')) return '';
  const pasan = [...recorridos.values()].filter((r) => { const a = saleDe(r) && paradaEn(r, origen); return a && (!destino || paradaEn(r, destino)); });
  const sale = origen === red.origen && nombresTerminal.length ? `<div class="filtros terminales" id="terminales" role="group" aria-label="Terminal de San Carlos">${['', ...nombresTerminal].map((t) => `<button type="button" id="t-${esc(t)}" data-terminal="${esc(t)}" aria-pressed="${(terminal ?? '') === t}">${esc(t || 'Todos')}</button>`).join('')}</div>` : '';
  if (pasan.length < 2) return sale;
  return `${sale}<div class="filtros" id="filtros" role="group" aria-label="Filtrar por línea"><button type="button" id="f-todas" data-linea="" aria-pressed="${!linea}">Todas</button>${pasan.map((r) => `<button type="button" id="f-${esc(r.id)}" data-linea="${esc(r.id)}" aria-pressed="${linea === r.id}" aria-label="Línea ${esc(r.numero)}, ${esc(r.nombre)}" style="--bus:${esc(colorDe(r))}">${esc(r.numero)}</button>`).join('')}</div>${linea ? `<p class="nota antes">${esc(recorridos.get(linea)?.nombre ?? '')}</p>` : ''}`;
}

function pintarBus({ b, r, u }, ahora) {
  const orden = u.sentido === -1 ? [...r.paradas].reverse() : r.paradas, s = u.sentido === -1 ? -1 : 1;
  const mia = !u.fuera && paradaEn(r, origen), falta = mia ? minutosHasta(r, u, mia.km) : null;
  const items = orden.map((p) => {
    const m = u.nivel === 'sin-senal' ? null : minutosHasta(r, u, p.km);
    return { o: p.km * s, html: `<li class="parada ${m == null && u.sentido ? 'pasada' : ''} ${p === mia ? 'mia' : ''}"><span>${esc(p.nombre)}</span><span>${m == null ? '' : enMin(m)}</span></li>` };
  });
  if (mia && !r.paradas.includes(mia)) items.push({ o: mia.km * s, html: `<li class="parada mia"><span>${esc(esPunto(origen) ? 'Estás aquí' : mia.nombre)}</span><span>${falta == null ? '' : enMin(falta)}</span></li>` });
  for (const a of estado.avisos) {
    const p = proyectar(r.linea, a.lat, a.lon);
    if (p.lejos < 1.5) items.push({ o: p.km * s + 0.02, html: `<li class="alerta">${rombo(a.tipo)}<button type="button" id="ha-${esc(a.id)}" data-aviso="${esc(a.id)}">${TIPOS_AVISO[a.tipo]}, ${hace((ahora - a.t) / 1000)}</button></li>` });
  }
  if (u.km != null && !u.fuera && u.nivel !== 'sin-senal') items.push({ o: u.km * s + 0.01, html: `<li class="aqui"><span class="bus ${u.nivel}" style="--bus:${esc(color(b, r))}">${BUS}</span><span>${esc(donde(r, u))}</span></li>` });
  items.sort((x, y) => x.o - y.o);
  const mio = compartiendo?.bus === b.id;
  return `<button type="button" class="volver" id="volver" data-volver>${ATRAS}Buses</button>
    <h2 class="con-figura">${figura(b)}${u.sentido ? `A ${esc(punta(r, u))}` : esc(r.nombre)}</h2>
    <p class="nota">${esc([`Línea ${r.numero}`, `bus ${b.numero}`, b.empresa, b.patente].filter(Boolean).join(', '))}</p>
    <p class="grande">${falta != null ? `${falta < 1 ? 'Llegando' : enMin(falta)} ${falta < 1 ? 'a' : 'para'} ${esc(esPunto(origen) ? 'donde estás' : mia.nombre)}` : esc(donde(r, u))}</p>
    ${b.prueba ? '' : `<p>${senalHtml(b, u)}</p>`}
    ${b.ocupacion ? `<p class="nota">${b.ocupacion.valor === 'lleno' ? 'Avisaron que viene lleno' : 'Avisaron que quedan asientos'}, ${hace((ahora - b.ocupacion.t) / 1000)}.</p>` : ''}
    <ol class="huincha" style="--ruta:${esc(color(b, r))}">${items.map((x) => x.html).join('')}</ol>
    <h3>Avisa a los que esperan</h3>
    <div class="botones">${b.prueba || fuente.demo || mio ? '' : '<button type="button" class="fuerte todo" id="abordo" data-abordo>Voy en este bus</button>'}
      <button type="button" class="plano" id="lleno" data-ocupacion="lleno">Viene lleno</button><button type="button" class="plano" id="asientos" data-ocupacion="asientos">Quedan asientos</button></div>
    ${b.prueba ? '' : '<p class="nota">Los minutos son una estimación. Si compartes tu ubicación, se usa solo para mostrar dónde va el bus.</p>'}`;
}

function pintarAviso(a, ahora) {
  return `<button type="button" class="volver" id="volver" data-volver>${ATRAS}Buses</button>
    <h2>${TIPOS_AVISO[a.tipo]} ${esc(cercaDe(a))}</h2>
    <p>${a.confirman === 1 ? 'Lo avisó 1 persona' : `Lo confirman ${a.confirman} personas`}, ${hace((ahora - a.t) / 1000)}.</p>
    <h3>¿Sigue ahí?</h3><div class="botones"><button type="button" class="fuerte" id="sigue" data-voto="1">Sigue ahí</button><button type="button" class="plano" id="ya-no" data-voto="0">Ya no está</button></div>
    <p class="nota">Los avisos se borran solos a los 45 minutos si nadie los confirma.</p>`;
}

let htmlPrevio = '';
function poner(html) {
  if (html === htmlPrevio) return;
  const a = document.activeElement, dentro = $('contenido').contains(a) && a.id;
  const sel = dentro && a.matches('input:not([type=number])') ? a.selectionStart : null;
  const corrido = $('filtros')?.scrollLeft, corridoT = $('terminales')?.scrollLeft;
  $('contenido').innerHTML = htmlPrevio = html;
  if (corrido && $('filtros')) $('filtros').scrollLeft = corrido;
  if (corridoT && $('terminales')) $('terminales').scrollLeft = corridoT;
  if (dentro) { const n = $(dentro); n?.focus({ preventScroll: true }); if (sel != null && n?.setSelectionRange) n.setSelectionRange(sel, sel); }
}

function pintar() {
  if (seccion === 'admin') return; // los formularios se repintan solo cuando algo cambia
  const ahora = fuente.ahora();
  const x = vista.tipo === 'bus' ? ubicados.find((y) => y.b.id === vista.id) : null;
  const a = vista.tipo === 'aviso' ? estado.avisos.find((y) => y.id === vista.id) : null;
  if (vista.tipo !== 'lista' && !x && !a) { vista = { tipo: 'lista' }; botonSeguir(); marcarRutas(); }
  poner(x ? pintarBus(x, ahora) : a ? pintarAviso(a, ahora) : pintarLista(ahora));
}
function pintarAdmin() { if (seccion === 'admin') poner(admin.html()); }

/** Líneas que se muestran en el mapa: la elegida, las que sirven para el viaje, o null si son todas. */
function lineasVisibles() {
  if (soloLinea) return new Set([soloLinea]);
  const b = vista.tipo === 'bus' && estado.buses.find((x) => x.id === vista.id);
  if (b) return new Set([b.recorrido]);
  if (seccion !== 'ver') return null;
  const sirven = [...recorridos.values()].filter(tramoDe).map((r) => r.id);
  return destino || linea || terminal || origen !== red.origen ? new Set(sirven) : null;
}
function marcarRutas() {
  const ids = eligiendo ? lineasPara(eligiendo) : lineasVisibles(), b = vista.tipo === 'bus' && estado.buses.find((x) => x.id === vista.id);
  const r = ids?.size === 1 ? recorridos.get([...ids][0]) : null;
  resaltar(ids, r ? color(b || {}, r) : '');
  // Con solo un paradero elegido los demás siguen a la vista, para cambiar tocando otro.
  const libre = !CENTRAL && !eligiendo && vista.tipo === 'lista' && !soloLinea && !linea && !destino;
  $('mapa').classList.toggle('tocable', !CENTRAL && !eligiendo && vista.tipo === 'lista');
  const suyas = ids && !libre && new Set([...ids].flatMap((id) => recorridos.get(id)?.paradas.map((p) => p.loc) ?? []));
  for (const { id, m } of localidades) m.getElement()?.classList.toggle('fuera-de-linea', !!suyas && !suyas.has(id) && id !== origen && id !== destino);
  acomodarNombres();
}
function botonSeguir() {
  if (!CENTRAL) { $('viaje').hidden = vista.tipo !== 'lista' || !!eligiendo; $('cuerpo').hidden = !!eligiendo; $('elegir').hidden = !eligiendo; }
  const con = vista.tipo === 'bus' && seccion === 'ver';
  $('seguir').hidden = !con || siguiendo;
}
function cinta() {
  const n = estado.buses.filter((b) => b.prueba).length;
  $('cinta').hidden = !n || !!eligiendo;
  $('cinta').textContent = `${n} ${n === 1 ? 'bus' : 'buses'} de prueba${estado.sim.factor > 1 ? ` a velocidad ×${estado.sim.factor}` : ''}`;
}

function abrir(v) {
  if (eligiendo) cerrarElegir();
  vista = v; siguiendo = true;
  if (panel.dataset.hoja !== 'media') ponerHoja('media');
  if (v.tipo === 'bus') {
    const x = ubicados.find((y) => y.b.id === v.id);
    if (x?.u.lat != null && x.u.nivel !== 'sin-senal') centrar(x.u.lat, x.u.lon, Math.max(12, mapa.getZoom()));
  }
  mover(); marcarRutas(); botonSeguir(); pintar();
  $('cuerpo').scrollTop = 0;
  $('volver')?.focus({ preventScroll: true });
}
function verBus(id) { if (seccion !== 'ver') irA('ver'); abrir({ tipo: 'bus', id }); }

function irA(s) {
  if (seccion === 'admin' && s !== 'admin') admin.salir();
  seccion = s; vista = { tipo: 'lista' }; soloLinea = null;
  mover(); marcarRutas(); botonSeguir();
  if (s === 'admin') pintarAdmin(); else pintar();
  $('cuerpo').scrollTop = 0;
}

let relojMensaje;
function decir(txt) {
  $('mensaje').textContent = txt; $('mensaje').hidden = false;
  clearTimeout(relojMensaje);
  relojMensaje = setTimeout(() => { $('mensaje').hidden = true; }, 7000);
}

let avisosPrevios = '';
async function actualizar() {
  let bien = true;
  try { estado = await fuente.estado(); }
  catch (err) { bien = false; decir(fuente.demo ? err.message : 'Sin conexión. Los buses reales pueden no estar donde se ven.'); }
  armar(); mover(); marcarRutas(); cinta();
  const firma = JSON.stringify(estado.avisos);
  if (firma !== avisosPrevios) { avisosPrevios = firma; pintarAvisosMapa(); }
  pintar();
  return bien;
}
async function enviar(accion, gracias) {
  try { await accion(); await actualizar(); pintarAdmin(); if (gracias) decir(gracias); return true; }
  catch (err) { pintarAdmin(); decir(err.message); return false; }
}

const admin = !CENTRAL ? { creando: false, salir() {} } : (await import('./admin.js')).crearAdmin({ red, fuente, esc, recorridos: () => [...recorridos.values()], estado: () => estado, enviar, refrescar: pintarAdmin, decir, verBus, dibujo, figura, figuraLinea });

/* ---------- Ingreso a la Central (solo con servidor: pide clave o código) ---------- */

function mostrarIngreso() {
  for (const f of ['form-chofer', 'form-admin']) { $(f).hidden = true; $(f).reset(); }
  $('error-ingreso').hidden = true;
  $('ingreso').showModal();
  $('ingreso').focus();
}
function elegirRol(rol) {
  $('error-ingreso').hidden = true;
  $('form-chofer').hidden = rol !== 'chofer';
  $('form-admin').hidden = rol !== 'admin';
  $(rol === 'chofer' ? 'codigo-chofer' : 'clave-ingreso').focus();
}

/* ---------- Voy a bordo ---------- */

function detener(txt) {
  if (compartiendo) navigator.geolocation.clearWatch(compartiendo.vigia);
  compartiendo = null;
  $('compartiendo').hidden = true;
  if (txt) decir(txt);
  pintar();
}
function subir(id) {
  if (!navigator.geolocation) { decir('Este navegador no entrega la ubicación.'); return; }
  if (compartiendo) detener();
  const b = estado.buses.find((x) => x.id === id);
  let ultimo = 0, fallas = 0;
  const vigia = navigator.geolocation.watchPosition(async ({ coords, timestamp }) => {
    if (coords.accuracy > 500 || Date.now() - timestamp > MIN || Date.now() - ultimo < 15_000) return;
    ultimo = Date.now();
    try { await fuente.abordo({ bus: id, lat: coords.latitude, lon: coords.longitude }); fallas = 0; }
    catch (err) { if (++fallas >= 3) detener(`Dejamos de compartir. ${err.message}`); else decir(err.message); }
  }, (err) => { if (err.code === 1) detener('Sin permiso de ubicación no se puede compartir. Puedes activarlo en el navegador.'); else decir('Buscando señal de GPS…'); }, { enableHighAccuracy: true, maximumAge: 10_000 });
  compartiendo = { bus: id, vigia };
  $('compartiendo-texto').textContent = `Compartiendo tu ubicación en el bus ${b.numero}`;
  $('compartiendo').hidden = false;
  decir('Gracias. Mantén esta página abierta mientras viajas.');
  pintar();
}

/* ---------- Eventos ---------- */

$('contenido').addEventListener('click', (ev) => {
  const x = ev.target.closest('button');
  if (!x) return;
  const d = x.dataset;
  if (seccion === 'admin') { if (x.type !== 'submit') admin.clic(d); return; }
  const id = vista.id;
  if (d.bus) abrir({ tipo: 'bus', id: d.bus });
  else if (d.aviso) abrir({ tipo: 'aviso', id: d.aviso });
  else if ('volver' in d) { if (CENTRAL) irA('admin'); else { vista = { tipo: 'lista' }; cambiarViaje(); } }
  else if (d.terminal != null) { terminal = d.terminal || null; cerrarFiltros(); if (destino && !destino.startsWith('r:') && ![...recorridos.values()].some(tramoDe)) { decir(`Desde ese terminal no hay micro directa a ${lugar(destino).nombre}.`); destino = ''; } cambiarViaje(); }
  else if (d.linea != null) { linea = d.linea === linea ? null : d.linea || null; verTodos = false; cambiarViaje(); }
  else if ('mas' in d) { verTodos = !verTodos; pintar(); mover(); }
  else if ('horarios' in d) { verHorarios = !verHorarios; pintar(); }
  else if ('abordo' in d) subir(id);
  else if (d.ocupacion) enviar(() => fuente.ocupacion({ bus: id, valor: d.ocupacion }), 'Gracias, ya lo ven los demás.');
  else if (d.voto) enviar(() => fuente.votar(id, d.voto === '1'), 'Gracias por confirmar.');
});
$('contenido').addEventListener('submit', (ev) => { ev.preventDefault(); admin.guardar(ev.target); });
$('contenido').addEventListener('input', (ev) => { if (seccion === 'admin' && admin.escribir(ev.target)) pintarAdmin(); });
if (CENTRAL) {
  $('salir').addEventListener('click', () => { fuente.salir(); irA('admin'); mostrarIngreso(); });
  $('ingreso').addEventListener('click', (ev) => { const b = ev.target.closest('[data-rol]'); if (b) elegirRol(b.dataset.rol); });
  $('ingreso').addEventListener('cancel', (ev) => ev.preventDefault());
  $('form-chofer').addEventListener('submit', (ev) => { ev.preventDefault(); location.href = `chofer.html#${encodeURIComponent($('codigo-chofer').value.trim())}`; });
  $('form-admin').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try { await fuente.entrar($('clave-ingreso').value); $('clave-ingreso').value = ''; await actualizar(); $('ingreso').close(); irA('admin'); }
    catch (err) { $('error-ingreso').textContent = err.message; $('error-ingreso').hidden = false; }
  });
} else {
  const entrar = () => { guardar('mibus-entro', '1'); $('ingreso').close(); };
  // La hora de San Carlos, aunque el teléfono esté en otra zona horaria.
  const enSanCarlos = (o) => new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', ...o });
  const fHora = enSanCarlos({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), fFecha = enSanCarlos({ weekday: 'long', day: 'numeric', month: 'long' });
  const reloj = () => { const t = new Date(); $('hora').textContent = fHora.format(t); $('fecha').textContent = fFecha.format(t); };
  reloj(); setInterval(reloj, 1_000);
  const portada = () => { $('ingreso').showModal(); $('ingreso').focus(); };
  if (!guardado('mibus-entro')) portada();
  $('salir').addEventListener('click', () => { guardar('mibus-entro', ''); guardar('mibus-paradero', ''); guardar('mibus-terminal', ''); terminal = null; origen = red.origen; destino = ''; cerrarFiltros(); abrirElegir('origen'); portada(); });
  $('entrar').addEventListener('click', entrar);
  $('ingreso').addEventListener('cancel', (ev) => { ev.preventDefault(); entrar(); });
}
$('detener').addEventListener('click', () => detener('Dejaste de compartir tu ubicación.'));
$('seguir').addEventListener('click', () => { siguiendo = true; botonSeguir(); acompanar(); });

/* ---------- Elegir un paradero en el mapa ---------- */

const sinTildes = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Al elegir destino, solo las líneas que pasan por donde está la persona. */
const lineasPara = (campo) => (campo === 'destino' ? new Set([...recorridos.values()].filter((r) => saleDe(r) && paradaEn(r, origen)).map((r) => r.id)) : null);

function nombrarViaje() {
  const prueba = destino.startsWith('r:') && recorridos.get(destino.slice(2));
  $('origen-nombre').textContent = origen === red.origen && terminal ? `Terminal ${terminal}` : lugar(origen).nombre;
  $('destino-nombre').textContent = prueba ? prueba.nombre : destino ? lugar(destino).nombre : 'Cualquier destino';
}
function abrirElegir(campo) {
  eligiendo = campo; vista = { tipo: 'lista' }; soloLinea = null;
  const primera = !guardado('mibus-paradero');
  $('elegir-cerrar').hidden = primera;
  $('cerca-de-mi').hidden = campo !== 'origen'; $('cercanos').hidden = true;
  $('elegir-titulo').textContent = campo === 'origen' ? '¿Dónde estás?' : '¿A dónde vas?';
  $('buscar').value = '';
  $('mapa').classList.add('eligiendo');
  document.body.classList.add('eligiendo');
  botonSeguir(); marcarRutas(); pintarOpciones(); cinta();
  ponerHoja('baja'); $('elegir').scrollTop = 0;
  const ids = lineasPara(campo), rs = ids && [...recorridos.values()].filter((r) => ids.has(r.id));
  if (campo === 'destino' && rs.length && rs.length < 8) encuadrar(rs.flatMap((r) => r.linea.puntos));
  else { const c = lugar(origen); centrar(c.lat, c.lon, primera ? 10.5 : 12); }
  ayudar();
}
const ayudar = () => { $('elegir-ayuda').textContent = mapa.getZoom() < LEJOS ? 'Toca tu zona en el mapa para acercarte.' : 'Toca tu paradero, o el punto del camino donde esperas.'; };
function cerrarElegir() {
  eligiendo = null;
  yo.clearLayers();
  $('mapa').classList.remove('eligiendo'); document.body.classList.remove('eligiendo');
  cinta();
  $('buscar').blur();
  botonSeguir(); marcarRutas();
}
function pintarOpciones() {
  const q = sinTildes($('buscar').value.trim()), ids = lineasPara(eligiendo);
  const filas = Object.entries(loc).filter(([id, p]) => sinTildes(p.nombre).includes(q) && !(eligiendo === 'destino' && id === origen)).map(([id, p]) => {
    const pasan = [...recorridos.values()].filter((r) => (!ids || ids.has(r.id)) && paradaEn(r, id));
    return { id, nombre: id === red.origen && eligiendo === 'origen' ? 'San Carlos, todos los terminales' : p.nombre, pasan, primero: id === red.origen };
  }).filter((x) => x.pasan.length).sort((a, b) => b.primero - a.primero || a.nombre.localeCompare(b.nombre, 'es'));
  const deTerminal = eligiendo === 'origen' ? (red.terminales ?? []).filter((t) => sinTildes(`san carlos terminal ${t.nombre} ${t.direccion}`).includes(q)).map((t) => ({ id: `t:${t.nombre}`, nombre: `Terminal ${t.nombre}`, calle: t.direccion, pasan: [...recorridos.values()].filter((r) => r.terminales?.includes(t.nombre)) })) : [];
  const extra = eligiendo === 'destino' ? [...recorridos.values()].filter((r) => r.prueba && sinTildes(r.nombre).includes(q)).map((r) => ({ id: `r:${r.id}`, nombre: r.nombre, pasan: [r] })) : [];
  const todas = [...(eligiendo === 'destino' && !q ? [{ id: '', nombre: 'Cualquier destino', pasan: [] }] : []), ...filas.filter((x) => x.primero), ...deTerminal, ...filas.filter((x) => !x.primero), ...extra];
  $('opciones').innerHTML = todas.map((x) => `<li><button type="button" class="opcion-lugar" data-lugar="${esc(x.id)}"><span><b>${esc(x.nombre)}</b>${x.calle ? `<small>${esc(x.calle)}</small>` : ''}</span>${x.pasan.length ? `<span class="numeros">${x.pasan.length > 6 ? `${x.pasan.length} líneas` : numeros(x.pasan)}</span>` : ''}</button></li>`).join('') || '<li class="nota">No hay un paradero con ese nombre.</li>';
}
/** Con la pantalla de elegir abierta fija ese campo. Si no, tocar un paradero muestra lo que viene hacia él. */
function elegirLugar(id) {
  const campo = eligiendo ?? 'origen', t = id.startsWith('t:') ? id.slice(2) : null;
  if (t) id = red.origen;
  cerrarFiltros();
  if (campo === 'destino' && id === origen) { decir('Ahí es donde estás. Elige otro paradero.'); return; }
  if (campo === 'destino') destino = id;
  else {
    origen = id; terminal = t;
    if (destino && !destino.startsWith('r:') && destino !== id && ![...recorridos.values()].some(tramoDe)) { decir(`Desde ahí no hay micro directa a ${lugar(destino).nombre}. Te mostramos las que pasan.`); destino = ''; }
  }
  if (eligiendo) cerrarElegir();
  if (panel.dataset.hoja !== 'media') ponerHoja('media');
  cambiarViaje();
  $('cuerpo').scrollTop = 0;
}
function tocarMapa(ll) {
  const px = (lat, lon) => mapa.latLngToContainerPoint([lat, lon]).distanceTo(mapa.latLngToContainerPoint(ll)), ids = lineasPara(eligiendo);
  const sirven = [...recorridos.values()].filter((r) => !ids || ids.has(r.id));
  const paradas = Object.entries(loc).filter(([id]) => sirven.some((r) => paradaEn(r, id))).map(([id, p]) => ({ id, d: px(p.lat, p.lon) })).sort((a, b) => a.d - b.d);
  if (!eligiendo) { if (paradas[0]?.d < 24) elegirLugar(paradas[0].id); return undefined; } // mirando la lista, tocar otro paradero lo cambia
  const lejos = mapa.getZoom() < LEJOS, principal = paradas.find((p) => !loc[p.id].menor);
  if (lejos && principal?.d < 22) return elegirLugar(principal.id);
  if (lejos) { const t = tapado(), z = 12.5; mapa.flyTo(mapa.unproject(mapa.project(ll, z).add([-t.x / 2, t.y / 2]), z), z, { duration: 0.6, animate: !quieto.matches }); return undefined; }
  if (paradas[0]?.d < 26) return elegirLugar(paradas[0].id);
  const cerca = sirven.map((r) => { const { km, lejos } = proyectar(r.linea, ll.lat, ll.lng); const [lat, lon] = puntoEnKm(r.linea, km); return { lat, lon, lejos }; }).sort((a, b) => a.lejos - b.lejos)[0];
  if (cerca && px(cerca.lat, cerca.lon) < 30) return elegirLugar(`@${cerca.lat.toFixed(5)},${cerca.lon.toFixed(5)}`);
  decir('Por ahí no pasa ningún recorrido. Toca un paradero o una línea.');
}
const metros = (km) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km.toFixed(1).replace('.', ',')} km`);
/** Busca el paradero o el punto del camino más cercano. La ubicación no sale del teléfono. */
function cercaDeMi() {
  const boton = $('cerca-de-mi'), fin = (txt) => { boton.disabled = false; $('cerca-texto').textContent = 'Cerca de mí'; if (txt) decir(txt); };
  if (!navigator.geolocation) { fin('Este navegador no entrega la ubicación.'); return; }
  boton.disabled = true; $('cerca-texto').textContent = 'Buscando…';
  navigator.geolocation.getCurrentPosition(({ coords: { latitude: lat, longitude: lon, accuracy } }) => {
    if (!eligiendo) { fin(); return; }
    const parada = Object.entries(loc).map(([id, p]) => ({ id, nombre: p.nombre, lat: p.lat, lon: p.lon, d: distanciaKm([lat, lon], [p.lat, p.lon]) })).sort((a, b) => a.d - b.d)[0];
    const camino = [...recorridos.values()].map((r) => { const q = proyectar(r.linea, lat, lon), [a, o] = puntoEnKm(r.linea, q.km); return { id: `@${a.toFixed(5)},${o.toFixed(5)}`, nombre: 'Punto del camino', lat: a, lon: o, d: q.lejos }; }).sort((a, b) => a.d - b.d)[0];
    if (Math.min(parada.d, camino.d) > 20) { fin('Estás lejos de los recorridos de San Carlos. Elige tu paradero en el mapa.'); return; }
    const opciones = [parada, ...(camino.d < parada.d - 0.15 ? [camino] : [])].sort((a, b) => a.d - b.d);
    yo.clearLayers();
    L.circle([lat, lon], { radius: Math.min(accuracy, 2000), className: 'm-yo', interactive: false }).addTo(yo);
    L.marker([lat, lon], { interactive: false, keyboard: false, zIndexOffset: 2500, icon: L.divIcon({ className: '', html: '<span class="yo"></span>', iconSize: [0, 0] }) }).addTo(yo);
    $('cercanos').hidden = false;
    $('cercanos').innerHTML = opciones.map((x) => `<li><button type="button" class="opcion-lugar" data-lugar="${esc(x.id)}"><b>${esc(x.nombre)}</b><span class="numeros">a unos ${metros(x.d)}</span></button></li>`).join('');
    ponerHoja('baja'); encuadrar([[lat, lon], ...opciones.map((x) => [x.lat, x.lon])]);
    fin();
  }, (e) => fin(e.code === 1 ? 'Falta el permiso de ubicación. También puedes tocar tu zona en el mapa.' : 'No pudimos encontrar tu ubicación. Toca tu zona en el mapa.'), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 });
}
const yo = L.layerGroup().addTo(mapa);
function ponerPines() {
  pines.clearLayers();
  for (const [id, clase] of [[origen, 'aca'], [destino, 'alla']]) {
    const t = id === red.origen && clase === 'aca' && terminal && red.terminales.find((x) => x.nombre === terminal && x.lat);
    if (!id || id.startsWith('r:') || (id === red.origen && !t)) continue;
    const p = t || lugar(id);
    L.marker([p.lat, p.lon], { interactive: false, keyboard: false, zIndexOffset: 1500, icon: L.divIcon({ className: '', html: `<span class="pin ${clase}"></span>`, iconSize: [0, 0] }) }).addTo(pines);
  }
}

function opcionesLoc() { return Object.entries(loc).sort((a, b) => a[1].nombre.localeCompare(b[1].nombre, 'es')).map(([id, p]) => `<option value="${esc(id)}">${esc(p.nombre)}</option>`).join(''); }
$('leyenda').innerHTML = LEYENDA.map(([c, t]) => `<li class="${c}">${c === 'l-bus' ? `<span class="bus">${BUS}</span>` : '<i></i>'}${t}</li>`).join('');
/** Donde estoy, a dónde voy y los buses que llegan primero. */
function puntosDelViaje() {
  const o = lugar(origen), d = destino && lugar(destino);
  const buses = ubicados.flatMap((x) => { const t = tramoDe(x.r); if (!t || x.u.nivel === 'sin-senal' || (t.sentido && x.u.sentido !== t.sentido)) return []; const falta = minutosHasta(x.r, x.u, t.a); return falta == null ? [] : [{ ...x.u, falta }]; }).sort((a, b) => a.falta - b.falta).slice(0, 3);
  return [o, ...(d ? [d] : []), ...buses].map((p) => [p.lat, p.lon]);
}
function cambiarViaje() {
  if (origen === destino) destino = '';
  if (!CENTRAL) {
    nombrarViaje(); ponerPines();
    guardar('mibus-paradero', origen); guardar('mibus-terminal', terminal ?? ''); guardar('mibus-destino', destino);
  }
  vista = { tipo: 'lista' };
  const ids = lineasVisibles(), rs = ids && CENTRAL || destino.startsWith('r:') ? [...recorridos.values()].filter((r) => ids.has(r.id)) : [];
  mostrados = null; mover();
  if (!CENTRAL && !destino.startsWith('r:')) encuadrar(linea && recorridos.has(linea) ? recorridos.get(linea).linea.puntos : puntosDelViaje());
  else encuadrar(rs.length ? rs.flatMap((r) => r.linea.puntos) : ['chillan', 'torrecillas', 'san-gregorio', 'san-fabian'].map((k) => [loc[k].lat, loc[k].lon]));
  marcarRutas(); botonSeguir(); pintar(); mover();
}
if (!CENTRAL) {
  $('lugar').innerHTML = opcionesLoc();
  for (const campo of ['origen', 'destino']) $(campo).addEventListener('click', () => abrirElegir(campo));
  const cancelar = () => { const campo = eligiendo; cerrarElegir(); ponerHoja('media'); cambiarViaje(); $(campo).focus({ preventScroll: true }); };
  $('elegir-cerrar').addEventListener('click', cancelar);
  addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && eligiendo) cancelar(); });
  $('buscar').addEventListener('input', pintarOpciones);
  $('buscar').addEventListener('focus', () => ponerHoja('alta'));
  for (const l of ['opciones', 'cercanos']) $(l).addEventListener('click', (ev) => { const b = ev.target.closest('[data-lugar]'); if (b) elegirLugar(b.dataset.lugar); });
  $('cerca-de-mi').addEventListener('click', cercaDeMi);
  $('invertir').addEventListener('click', () => { if (destino && !destino.startsWith('r:')) { [origen, destino] = [destino, origen]; terminal = null; cerrarFiltros(); cambiarViaje(); } });

  $('tipos-aviso').innerHTML = Object.entries(TIPOS_AVISO).map(([id, n], i) => `<label><input type="radio" name="tipo" value="${id}" ${i ? '' : 'checked'}>${rombo(id)}${n}</label>`).join('');
  $('avisar').addEventListener('click', () => { $('lugar').value = esPunto(origen) ? masCercana(lugar(origen).lat, lugar(origen).lon) : origen; $('dialogo-aviso').showModal(); });
  $('cancelar-aviso').addEventListener('click', () => $('dialogo-aviso').close());
  $('form-aviso').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const tipo = new FormData(ev.target).get('tipo'), p = loc[$('lugar').value];
    $('dialogo-aviso').close();
    enviar(() => fuente.avisar({ tipo, lat: p.lat, lon: p.lon }), 'Aviso publicado. Gracias.');
  });
}

/* Panel deslizable: se arrastra desde arriba, o se toca la barra. */
let arrastre = null;
for (const el of [$('asa'), $('cabeza')]) {
  el.addEventListener('pointerdown', (ev) => {
    if (ancha.matches || (el !== $('asa') && ev.target.closest('button'))) return;
    arrastre = { y: ev.clientY, h: panel.offsetHeight, movido: false, t: ev.timeStamp };
    el.setPointerCapture(ev.pointerId);
  });
  el.addEventListener('pointermove', (ev) => {
    if (!arrastre) return;
    const d = arrastre.y - ev.clientY;
    if (Math.abs(d) > 4) arrastre.movido = true;
    if (!arrastre.movido) return;
    panel.classList.add('arrastrando');
    panel.style.height = `${Math.max(100, Math.min(innerHeight - 40, arrastre.h + d))}px`;
  });
  const soltar = (ev) => {
    if (!arrastre) return;
    const { movido, y, t } = arrastre;
    arrastre = null;
    panel.classList.remove('arrastrando');
    if (!movido) return;
    const meta = panel.offsetHeight + (y - ev.clientY) / Math.max(1, ev.timeStamp - t) * 180; // un gesto rápido llega más lejos
    ponerHoja(Object.entries(alturas()).reduce((a, b) => (Math.abs(b[1] - meta) < Math.abs(a[1] - meta) ? b : a))[0]);
    $('asa').dataset.arrastrada = ev.timeStamp;
  };
  el.addEventListener('pointerup', soltar);
  el.addEventListener('pointercancel', soltar);
}
$('asa').addEventListener('click', (ev) => {
  if (ev.timeStamp - ($('asa').dataset.arrastrada ?? -1e9) < 400) return; // fue un arrastre, no un toque
  ponerHoja(panel.dataset.hoja === 'media' ? 'alta' : 'media');
});
addEventListener('resize', () => ponerHoja(panel.dataset.hoja));
const cerrarLeyenda = () => { $('leyenda').hidden = true; $('info').setAttribute('aria-expanded', 'false'); };
for (const el of [$('mapa'), panel]) el.addEventListener('pointerdown', cerrarLeyenda);
$('info').addEventListener('click', () => { const abrir = $('leyenda').hidden; $('leyenda').hidden = !abrir; $('info').setAttribute('aria-expanded', String(abrir)); });
ponerHoja('media');

new ResizeObserver(() => mapa.invalidateSize()).observe($('mapa'));
irA(CENTRAL ? 'admin' : 'ver');
await actualizar();
if (CENTRAL || guardado('mibus-paradero')) cambiarViaje(); else abrirElegir('origen');
if (CENTRAL) {
  pintarAdmin();
  $('salir').hidden = fuente.demo;
  if (!fuente.esAdmin) mostrarIngreso();
}
requestAnimationFrame(cuadro);
// Se pregunta cada 5 segundos, no todos a la vez, menos seguido si el servidor falla y nada con la pantalla apagada.
let fallas = 0, proxima;
const otraVez = () => {
  const cada = (fuente.demo ? 30_000 : Math.min(60_000, 5_000 * 2 ** fallas)) * (0.85 + Math.random() * 0.3);
  clearTimeout(proxima);
  proxima = setTimeout(async () => {
    if (!document.hidden) fallas = (await actualizar()) ? 0 : fallas + 1;
    otraVez();
  }, cada);
};
otraVez();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { fallas = 0; actualizar(); otraVez(); } });
setInterval(pintar, 2_000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register(new URL('sw.js', import.meta.url)).catch(() => {});
