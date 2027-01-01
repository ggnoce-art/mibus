/* global L */
import { crearFuente } from './fuente.js';
import { TIPOS_AVISO } from './motor/central.js';
import { proyectar } from './motor/geo.js';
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
let origen = !CENTRAL && Object.hasOwn(loc, guardado('mibus-origen')) ? guardado('mibus-origen') : red.origen;
let destino = !CENTRAL && Object.hasOwn(loc, guardado('mibus-destino')) ? guardado('mibus-destino') : '';
let seccion = 'ver', vista = { tipo: 'lista' }, siguiendo = true, soloLinea = null, compartiendo = null, armadosDe = '';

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
  const m = L.marker([p.lat, p.lon], { keyboard: false, zIndexOffset: -2000, icon: L.divIcon({ className: '', html: `<span class="ciudad ${id === red.origen ? 'principal' : p.menor ? 'menor' : ''}">${esc(p.nombre)}</span>`, iconSize: null, iconAnchor: [5, 10] }) }).addTo(mapa);
  m.on('click', () => {
    if (admin.creando) admin.agregarPunto({ lat: p.lat, lon: p.lon, nombre: p.nombre, loc: id });
    else if (!CENTRAL && id !== origen) { destino = id; cambiarViaje(); }
  });
  return { id, m };
});
const nivelZoom = () => {
  const z = mapa.getZoom();
  $('mapa').classList.toggle('medio', z < 11.5);
  $('mapa').classList.toggle('muy-lejos', z < 9.5);
};
mapa.on('zoomend', nivelZoom); nivelZoom();
mapa.on('click', (ev) => { if (admin.creando) admin.agregarPunto({ lat: +ev.latlng.lat.toFixed(5), lon: +ev.latlng.lng.toFixed(5) }); });
mapa.on('dragstart', () => { if (vista.tipo === 'bus') { siguiendo = false; botonSeguir(); } });

/* El panel tapa parte del mapa: abajo en el teléfono, a la izquierda en pantallas anchas. */
const ancha = matchMedia('(min-width: 900px)');
const panel = $('panel');
const alturas = () => ({ baja: 148, media: Math.round(innerHeight * 0.54), alta: innerHeight - 64 });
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
  const extra = [...recorridos.values()].filter((r) => r.prueba);
  $('destino').innerHTML = `<option value="">Cualquier destino</option>${opcionesLoc()}${extra.length ? `<optgroup label="Recorridos de prueba">${extra.map((r) => `<option value="r:${esc(r.id)}">${esc(r.nombre)}</option>`).join('')}</optgroup>` : ''}`;
  if (destino.startsWith('r:') && !recorridos.has(destino.slice(2))) destino = '';
  $('destino').value = destino;
}

/* ---------- Buses en vivo ---------- */

const marcas = new Map(); // id -> { m, lat, lon, html }
let ubicados = [];

/** Kilómetros de origen y destino en un recorrido, si sirve para este viaje. */
function tramoDe(r) {
  if (destino.startsWith('r:')) return r.id === destino.slice(2) ? { a: 0, b: r.linea.largo, sentido: 0 } : null;
  const a = r.paradas.find((p) => p.loc === origen), b = destino ? r.paradas.find((p) => p.loc === destino) : null;
  if (!a || (destino && !b)) return null;
  return { a: a.km, b: b?.km, sentido: b ? Math.sign(b.km - a.km) : 0 };
}

function mover() { // corre varias veces por segundo
  const ahora = fuente.ahora();
  ubicados = [];
  const vistos = new Set(), visibles = lineasVisibles();
  for (const b of estado.buses) {
    const r = recorridos.get(b.recorrido);
    if (!r) continue;
    const u = ubicar(b, r, estado.sim, ahora);
    ubicados.push({ b, r, u });
    if (u.nivel === 'sin-senal' || (visibles && !visibles.has(r.id))) continue;
    vistos.add(b.id);
    const elegido = vista.tipo === 'bus' && vista.id === b.id;
    const html = `<span style="--bus:${esc(color(b, r))}" class="bus ${u.nivel} ${elegido ? 'elegido' : ''}">${BUS}<b>${esc(r.numero)}</b></span>`;
    let x = marcas.get(b.id);
    if (!x) {
      const m = L.marker([u.lat, u.lon], { title: `Línea ${r.numero}, ${r.nombre}`, alt: `Línea ${r.numero}, ${r.nombre}`, icon: icono(html), keyboard: false }).addTo(mapa)
        .on('click', (ev) => { if (admin.creando) admin.agregarPunto({ lat: +ev.latlng.lat.toFixed(5), lon: +ev.latlng.lng.toFixed(5) }); else verBus(b.id); });
      marcas.set(b.id, x = { m, lat: u.lat, lon: u.lon, html });
    }
    if (x.html !== html) { x.html = html; x.m.setIcon(icono(html)); x.m.setZIndexOffset(elegido ? 3000 : u.nivel === 'vivo' ? 1000 : 0); }
    // Los buses de prueba ya vienen continuos; el GPS real llega cada 10 s y se suaviza.
    const f = b.prueba || quieto.matches ? 1 : 0.08;
    x.lat += (u.lat - x.lat) * f; x.lon += (u.lon - x.lon) * f;
    x.m.setLatLng([x.lat, x.lon]);
    if (elegido && siguiendo && !mapa._animatingZoom) centrar(x.lat, x.lon);
  }
  for (const [id, x] of marcas) if (!vistos.has(id)) { x.m.remove(); marcas.delete(id); }
}
const icono = (html) => L.divIcon({ className: '', html, iconSize: [0, 0] });

let ultimoCuadro = 0;
function cuadro(t) {
  if (t - ultimoCuadro > (quieto.matches ? 1000 : 66)) { ultimoCuadro = t; mover(); }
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
  const [, p] = Object.entries(loc).reduce((m, x) => { const d = Math.hypot(x[1].lat - a.lat, (x[1].lon - a.lon) * 0.8); return d < m[0] ? [d, x[1]] : m; }, [Infinity, null]);
  return `cerca de ${p.nombre}`;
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

function filaBus({ b, r, u, falta }) {
  const oc = b.ocupacion?.valor;
  return `<li><button type="button" class="fila" id="v-${esc(b.id)}" data-bus="${esc(b.id)}">
    ${figura(b)}<span class="detalle"><b>A ${esc(punta(r, u))}</b>
    <small>${esc(donde(r, u))}${oc ? `. ${oc === 'lleno' ? 'Viene lleno' : 'Quedan asientos'}` : ''}</small>${b.prueba ? '' : senalHtml(b, u)}</span>
    <span class="hora">${falta == null ? '' : enMin(falta)}</span></button></li>`;
}

function salidasHtml(ahora) {
  if (origen !== red.origen || destino.startsWith('r:')) return '';
  const filas = base.filter((r) => tramoDe(r)).map((r) => {
    const p = proximasSalidas(r, ahora, red.zonaHoraria);
    if (!p) return '';
    const cuando = p.enDias === 0 ? 'Hoy' : p.enDias === 1 ? 'Mañana' : DIAS[p.dia][0].toUpperCase() + DIAS[p.dia].slice(1);
    return `<li>${figuraLinea(r)}<div><b>${esc(r.nombre)}</b>${destino ? `<small>${esc(r.empresas.join(', '))}</small>` : ''}${destino && r.tambienPasa ? `<small>También por ${esc(r.tambienPasa.join(', '))}</small>` : ''}</div><span class="horas">${p.horas.slice(0, 3).join('  ')}<small>${cuando}</small></span></li>`;
  }).join('');
  return `<h3>Salidas desde San Carlos</h3><ul class="lista salidas">${filas}</ul>
    <p class="nota">Horarios de la <a href="https://www.sancarlos.cl/pdf/tto-HorarioBuses.pdf" target="_blank" rel="noopener">Municipalidad</a>, sin fecha. Confirma en el terminal, sobre todo en feriados.</p>`;
}

function pintarLista(ahora) {
  const nombreO = loc[origen].nombre;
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
  const titulo = prueba ? prueba.nombre : destino ? `Hacia ${loc[destino].nombre}` : 'Próximos buses';
  const hay = [...recorridos.values()].some((r) => tramoDe(r));
  return `<h2>${esc(titulo)}</h2>
    ${prueba ? `<ol>${pasaron.map(filaBus).join('') || '<li class="nota">Este recorrido no tiene buses.</li>'}</ol>` : `
    ${vienen.length ? `<ol>${vienen.slice(0, 8).map(filaBus).join('')}</ol>${vienen.length > 8 ? `<p class="nota">Y ${vienen.length - 8} más en el mapa.</p>` : ''}` : `<p class="nota">${hay ? destino ? 'Ningún bus con señal va llegando en ese sentido.' : 'Ningún bus con señal viene hacia acá en este momento.' : `No hay un recorrido directo cargado. Prueba con un transbordo en ${esc(loc[red.origen].nombre)}.`}</p>`}
    ${vuelven.length ? `<h3>Vienen de vuelta a ${esc(nombreO)}</h3><ol>${vuelven.slice(0, 4).map(filaBus).join('')}</ol>` : ''}
    ${pasaron.length && destino ? `<h3>Ya pasaron</h3><ol>${pasaron.slice(0, 5).map(filaBus).join('')}</ol>` : ''}`}
    ${salidasHtml(ahora)}`;
}

function pintarBus({ b, r, u }, ahora) {
  const orden = u.sentido === -1 ? [...r.paradas].reverse() : r.paradas, s = u.sentido === -1 ? -1 : 1;
  const mia = !u.fuera && r.paradas.find((p) => p.loc === origen), falta = mia ? minutosHasta(r, u, mia.km) : null;
  const items = orden.map((p) => {
    const m = u.nivel === 'sin-senal' ? null : minutosHasta(r, u, p.km);
    return { o: p.km * s, html: `<li class="parada ${m == null && u.sentido ? 'pasada' : ''} ${p === mia ? 'mia' : ''}"><span>${esc(p.nombre)}</span><span>${m == null ? '' : enMin(m)}</span></li>` };
  });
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
    <p class="grande">${falta != null ? `${falta < 1 ? 'Llegando' : enMin(falta)} ${falta < 1 ? 'a' : 'para'} ${esc(mia.nombre)}` : esc(donde(r, u))}</p>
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
  $('contenido').innerHTML = htmlPrevio = html;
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
  return destino || origen !== red.origen ? new Set(sirven) : null;
}
function marcarRutas() {
  const ids = lineasVisibles(), b = vista.tipo === 'bus' && estado.buses.find((x) => x.id === vista.id);
  const r = ids?.size === 1 ? recorridos.get([...ids][0]) : null;
  resaltar(ids, r ? color(b || {}, r) : '');
  const suyas = ids && new Set([...ids].flatMap((id) => recorridos.get(id)?.paradas.map((p) => p.loc) ?? []));
  for (const { id, m } of localidades) m.getElement()?.classList.toggle('fuera-de-linea', !!suyas && !suyas.has(id));
}
function botonSeguir() {
  if (!CENTRAL) $('viaje').hidden = vista.tipo !== 'lista';
  const con = vista.tipo === 'bus' && seccion === 'ver';
  $('seguir').hidden = !con || siguiendo;
}
function cinta() {
  const n = estado.buses.filter((b) => b.prueba).length;
  $('cinta').hidden = !n;
  $('cinta').textContent = `${n} ${n === 1 ? 'bus' : 'buses'} de prueba${estado.sim.factor > 1 ? ` a velocidad ×${estado.sim.factor}` : ''}`;
}

function abrir(v) {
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
  $('salir').addEventListener('click', () => { guardar('mibus-entro', ''); vista = { tipo: 'lista' }; cambiarViaje(); portada(); });
  $('entrar').addEventListener('click', entrar);
  $('ingreso').addEventListener('cancel', (ev) => { ev.preventDefault(); entrar(); });
}
$('detener').addEventListener('click', () => detener('Dejaste de compartir tu ubicación.'));
$('seguir').addEventListener('click', () => { siguiendo = true; botonSeguir(); mover(); });

function opcionesLoc() { return Object.entries(loc).sort((a, b) => a[1].nombre.localeCompare(b[1].nombre, 'es')).map(([id, p]) => `<option value="${esc(id)}">${esc(p.nombre)}</option>`).join(''); }
$('leyenda').innerHTML = LEYENDA.map(([c, t]) => `<li class="${c}">${c === 'l-bus' ? `<span class="bus">${BUS}</span>` : '<i></i>'}${t}</li>`).join('');
function cambiarViaje() {
  if (origen === destino) destino = '';
  if (!CENTRAL) {
    $('origen').value = origen; $('destino').value = destino;
    guardar('mibus-origen', origen); guardar('mibus-destino', destino);
  }
  vista = { tipo: 'lista' };
  const ids = lineasVisibles(), rs = ids ? [...recorridos.values()].filter((r) => ids.has(r.id)) : [];
  encuadrar(rs.length ? rs.flatMap((r) => r.linea.puntos) : ['chillan', 'torrecillas', 'san-gregorio', 'san-fabian'].map((k) => [loc[k].lat, loc[k].lon]));
  mover(); marcarRutas(); botonSeguir(); pintar();
}
if (!CENTRAL) {
  $('origen').innerHTML = $('lugar').innerHTML = opcionesLoc();
  $('origen').addEventListener('change', (e) => { origen = e.target.value; cambiarViaje(); });
  $('destino').addEventListener('change', (e) => { destino = e.target.value; cambiarViaje(); });
  $('invertir').addEventListener('click', () => { if (destino && !destino.startsWith('r:')) { [origen, destino] = [destino, origen]; cambiarViaje(); } });

  $('tipos-aviso').innerHTML = Object.entries(TIPOS_AVISO).map(([id, n], i) => `<label><input type="radio" name="tipo" value="${id}" ${i ? '' : 'checked'}>${rombo(id)}${n}</label>`).join('');
  $('avisar').addEventListener('click', () => { $('lugar').value = origen; $('dialogo-aviso').showModal(); });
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
cambiarViaje();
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
