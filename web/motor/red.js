// Recorridos, horarios y posición de los buses. Corre igual en el navegador y en Node.
import { crearLinea, proyectar, puntoEnKm } from './geo.js';

export const VELOCIDAD = 40; // km/h, si el recorrido no trae la suya
const PARADA_SEG = 40;       // detención de un bus de prueba en cada parada
const PUNTA_SEG = 240;       // y en cada punta del recorrido
export const VIVO_SEG = 120; // una señal más nueva que esto cuenta como "en vivo"
export const PERDIDA_SEG = 1200; // más vieja que esto, el bus sale del mapa

const COLORES = ['#1450c8', '#c62828', '#6a1b9a', '#00796b', '#ad1457', '#d84a00', '#2e7d32', '#0277bd', '#5d4037', '#455a64'];
/** Color de un recorrido. Los creados en la app reciben uno fijo según su id. */
export const colorDe = (r) => r.color ?? COLORES[[...r.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORES.length];

/**
 * Prepara un recorrido. Dos formas:
 *  - de red.json: paradas = ids de localidades
 *  - creado en la app: puntos = [{ lat, lon, nombre? }]; los que tienen nombre son paradas
 * trazo (opcional) = línea precisa por los caminos.
 */
export function armarRecorrido(r, localidades) {
  const puntos = r.puntos ?? r.paradas.map((id) => {
    if (!localidades[id]) throw new Error(`Recorrido ${r.id}: no existe la localidad ${id}`);
    return { loc: id, ...localidades[id] };
  });
  const linea = crearLinea(r.trazo ?? puntos.map((p) => [p.lat, p.lon]));
  let previo = 0;
  const paradas = puntos.map((p, i) => ({ ...p, km: r.trazo ? Math.max(previo, proyectar(linea, p.lat, p.lon).km) : linea.km[i] }))
    .map((p) => { previo = p.km; return p; }).filter((p) => p.nombre);
  return { ...r, puntos, linea, paradas, velocidad: r.velocidad ?? VELOCIDAD, ciclo: null };
}

/* ---- Buses de prueba: su posición es una función de la hora, así todos ven lo mismo sin enviar nada ---- */

function ciclo(r) {
  if (r.ciclo) return r.ciclo;
  const tramos = [];
  let t = 0;
  const seguir = (seg, a, b, sentido) => { if (seg > 0) tramos.push({ t0: t, t1: t += seg, a, b, sentido }); };
  const marcas = [...new Set([0, ...r.paradas.map((p) => p.km), r.linea.largo])].sort((x, y) => x - y);
  for (const sentido of [1, -1]) {
    const m = sentido === 1 ? marcas : [...marcas].reverse();
    for (let i = 1; i < m.length; i++) {
      seguir(Math.abs(m[i] - m[i - 1]) / r.velocidad * 3600, m[i - 1], m[i], sentido);
      const punta = i === m.length - 1;
      seguir(punta ? PUNTA_SEG : PARADA_SEG, m[i], m[i], punta ? -sentido : sentido); // en la punta ya mira de vuelta
    }
  }
  return (r.ciclo = { tramos, total: t });
}

export const relojPrueba = (sim, ahora) => sim.base + (ahora - sim.desde) * sim.factor;

export function simular(r, desfase, tPrueba) {
  const c = ciclo(r);
  const t = (((tPrueba / 1000 + desfase * c.total) % c.total) + c.total) % c.total;
  const x = c.tramos.find((y) => t < y.t1) ?? c.tramos.at(-1);
  return { km: x.a + (x.b - x.a) * (t - x.t0) / (x.t1 - x.t0), sentido: x.sentido, detenido: x.a === x.b };
}

/** Dónde está un bus ahora. nivel: 'prueba' | 'vivo' | 'reciente' | 'sin-senal' */
export function ubicar(bus, r, sim, ahora) {
  if (bus.prueba) {
    const s = simular(r, bus.desfase, relojPrueba(sim, ahora));
    const [lat, lon] = puntoEnKm(r.linea, s.km);
    return { ...s, lat, lon, nivel: 'prueba', edad: 0 };
  }
  const p = bus.posicion;
  if (!p) return { nivel: 'sin-senal' };
  const edad = Math.max(0, (ahora - p.t) / 1000);
  if (edad > PERDIDA_SEG) return { nivel: 'sin-senal', edad };
  return { ...p, edad, nivel: edad <= VIVO_SEG ? 'vivo' : 'reciente' };
}

/** Minutos que le faltan a un bus para llegar a un km, o null si va para el otro lado o fuera de ruta. */
export function minutosHasta(r, u, km) {
  if (u.km == null || !u.sentido || u.fuera || (km - u.km) * u.sentido < -0.05) return null;
  const entre = r.paradas.filter((p) => (p.km - u.km) * u.sentido > 0.05 && (km - p.km) * u.sentido > 0.05).length;
  return Math.max(0, Math.abs(km - u.km) / r.velocidad * 60 + entre * PARADA_SEG / 60);
}

/* ---- Horarios de salida ---- */

const formatos = new Map();
export function horaChile(ms, tz) {
  if (!formatos.has(tz)) formatos.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit' }));
  const p = Object.fromEntries(formatos.get(tz).formatToParts(ms).map((x) => [x.type, x.value]));
  return { hora: `${p.hour}:${p.minute}`, dia: p.weekday };
}
const tipoDia = (dia) => (dia === 'Sun' ? 'domingo' : dia === 'Sat' ? 'sabado' : 'semana');
const aMin = (h) => +h.slice(0, 2) * 60 + +h.slice(3);
const aHora = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function salidasDelDia(r, tipo) {
  if (r.frecuencia) {
    const [desde, hasta, cada] = r.frecuencia[tipo], out = [];
    for (let m = aMin(desde); m <= aMin(hasta); m += cada) out.push(aHora(m));
    return out;
  }
  return r.salidas?.[tipo] ?? [];
}

/** Próximas salidas; si hoy no queda ninguna, las del próximo día con servicio. */
export function proximasSalidas(r, ahora, tz, n = 4) {
  for (let d = 0; d < 8; d++) {
    const { hora, dia } = horaChile(ahora + d * 86_400_000, tz);
    const l = salidasDelDia(r, tipoDia(dia)).filter((h) => d > 0 || h >= hora);
    if (l.length) return { enDias: d, dia, horas: l.slice(0, n) };
  }
  return null;
}
