// La central: buses, recorridos creados, posiciones y avisos, con todas las reglas.
// La usa el servidor; en la demo corre dentro del navegador.
import { distanciaKm, proyectar, puntoEnKm } from './geo.js';
import { armarRecorrido, relojPrueba, VIVO_SEG } from './red.js';

const MIN = 60_000;
export const TIPOS_AVISO = { taco: 'Taco', accidente: 'Accidente', corte: 'Camino cortado' };
export const FACTORES = [1, 10, 30];
export const REGLAS = {
  maxBuses: 500, maxRecorridos: 200, maxPuntos: 300, maxAvisos: 200,
  velocidadMaxKmh: 150,
  lejosKm: 1,          // más lejos que esto del camino, el bus va fuera de ruta
  lejosSinTrazoKm: 5,  // las líneas rectas entre localidades se alejan bastante del camino real
  zonaKm: 15,          // los avisos tienen que ser cerca de alguna localidad o recorrido
  avisosPorPersona: 10,
  avisoDuraMin: 45, ocupacionDuraMin: 60, votosParaBorrar: 2,
};

export class ErrorUso extends Error {}
const exigir = (ok, msg) => { if (!ok) throw new ErrorUso(msg); };
const texto = (x, max, que) => {
  const s = typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : '';
  exigir(s && s.length <= max, `${que}: escribe entre 1 y ${max} caracteres.`);
  return s;
};
const coordenada = (lat, lon) => exigir(Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180, 'Ubicación no válida.');
const sesionValida = (s) => exigir(typeof s === 'string' && s.length >= 8 && s.length <= 64, 'Falta la sesión.');
const plano = (x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : ''); // un objeto malicioso no llega a String()
const azar = (n, letras) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => letras[b % letras.length]).join('');
const nuevoId = () => azar(10, '0123456789abcdef');
const nuevoCodigo = () => azar(8, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789').replace(/^.{4}/, '$&-');

export class Central {
  constructor(red, guardado = null, ahora = Date.now()) {
    this.localidades = red.localidades;
    this.base = new Map(red.recorridos.map((r) => [r.id, armarRecorrido(r, red.localidades)]));
    this.propios = new Map((guardado?.recorridos ?? []).map((r) => [r.id, r]));
    // Recorridos guardados antes de que existieran los números de línea.
    let ultima = Math.max(0, ...[...this.base.values(), ...this.propios.values()].map((x) => x.numero ?? 0));
    for (const r of this.propios.values()) r.numero ??= ++ultima;
    this.armados = new Map([...this.propios].map(([id, r]) => [id, armarRecorrido(r, red.localidades)]));
    this.buses = new Map((guardado?.buses ?? []).map((b) => [b.id, b]));
    for (const b of this.buses.values()) b.codigo ??= nuevoCodigo(); // lo publicado viene sin códigos
    this.sim = guardado?.sim ?? { base: ahora, desde: ahora, factor: 1 };
    this.posiciones = new Map(); // bus -> { lat, lon, km, lejos, fuera, sentido, t, fuente }
    this.pasajeros = new Map();  // bus -> [{ sesion, lat, lon, t }]
    this.ocupacion = new Map();
    this.avisos = new Map();
    this.siguiente = 1;
    this.saltos = new Map();     // bus -> última señal rechazada por saltar
    this.version = 1;            // sube cuando cambian los buses o los recorridos
  }

  recorrido(id) { return this.base.get(id) ?? this.armados.get(id); }
  /** Lo que debe sobrevivir a un reinicio. */
  guardable() { return { recorridos: [...this.propios.values()], buses: [...this.buses.values()], sim: this.sim }; }

  /** Lo mismo, pero apto para quedar a la vista de todos: sin códigos de chofer. */
  publicable() { const g = this.guardable(); return { ...g, buses: g.buses.map(({ codigo, ...b }) => b) }; }

  /* ---- Administración ---- */

  administrar(accion, d, ahora) {
    const acciones = {
      'guardar-bus': () => this.#guardarBus(d),
      'borrar-bus': () => { exigir(this.buses.has(d.id), 'Ese bus no existe.'); this.#olvidarBus(d.id); },
      'guardar-recorrido': () => this.#guardarRecorrido(d),
      'borrar-recorrido': () => {
        exigir(this.propios.has(d.id), 'Solo se pueden borrar los recorridos creados aquí.');
        const usan = [...this.buses.values()].filter((b) => b.recorrido === d.id);
        exigir(usan.every((b) => b.prueba), 'Hay buses reales en ese recorrido. Cámbialos primero.');
        usan.forEach((b) => this.#olvidarBus(b.id));
        this.propios.delete(d.id); this.armados.delete(d.id);
      },
      'flota-prueba': () => this.#flotaPrueba(d.cantidad),
      'borrar-pruebas': () => { for (const b of [...this.buses.values()]) if (b.prueba) this.#olvidarBus(b.id); },
      velocidad: () => {
        exigir(FACTORES.includes(d.factor), 'Velocidad no válida.');
        this.sim = { base: relojPrueba(this.sim, ahora), desde: ahora, factor: d.factor }; // los buses siguen desde donde van
      },
    };
    exigir(Object.hasOwn(acciones, plano(accion)), 'Acción no válida.');
    const id = acciones[accion]() ?? null;
    this.version++;
    return id;
  }

  #olvidarBus(id) { for (const m of [this.buses, this.saltos, this.posiciones, this.pasajeros, this.ocupacion]) m.delete(id); }

  #guardarBus(d) {
    const previo = d.id ? this.buses.get(d.id) : null;
    exigir(!d.id || previo, 'Ese bus no existe.');
    exigir(previo || this.buses.size < REGLAS.maxBuses, `Hay un máximo de ${REGLAS.maxBuses} buses.`);
    const patente = plano(d.patente).toUpperCase().replace(/[^A-Z0-9]/g, '');
    exigir(patente ? /^[A-Z0-9]{5,6}$/.test(patente) : d.prueba, 'Patente: debe tener 5 o 6 letras y números.');
    exigir(this.recorrido(d.recorrido), 'Elige un recorrido.');
    const numero = texto(plano(d.numero), 6, 'Número');
    const otros = [...this.buses.values()].filter((b) => b.id !== d.id);
    exigir(!patente || !otros.some((b) => b.patente === patente), 'Ya hay un bus con esa patente.');
    exigir(d.color == null || typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color), 'Color no válido.');
    const bus = {
      id: previo?.id ?? nuevoId(), numero, patente, empresa: texto(d.empresa, 60, 'Empresa'), recorrido: d.recorrido, prueba: d.prueba === true,
      codigo: previo?.codigo ?? nuevoCodigo(), desfase: previo?.desfase ?? crypto.getRandomValues(new Uint16Array(1))[0] / 65536,
      ...(d.color ? { color: d.color.toLowerCase() } : {}), // sin color propio usa el de su recorrido
    };
    if (previo && (previo.recorrido !== bus.recorrido || previo.prueba !== bus.prueba)) this.#olvidarBus(bus.id);
    this.buses.set(bus.id, bus);
    return bus.id;
  }

  #guardarRecorrido(d) {
    exigir(this.propios.size < REGLAS.maxRecorridos, `Hay un máximo de ${REGLAS.maxRecorridos} recorridos.`);
    const nombre = texto(d.nombre, 60, 'Nombre');
    exigir(Array.isArray(d.puntos) && d.puntos.length >= 2 && d.puntos.length <= REGLAS.maxPuntos, 'Marca al menos 2 puntos en el mapa.');
    const puntos = d.puntos.map((p) => {
      coordenada(p?.lat, p?.lon);
      const q = { lat: p.lat, lon: p.lon };
      if (p.nombre) q.nombre = texto(p.nombre, 40, 'Nombre de la parada');
      if (typeof p.loc === 'string' && Object.hasOwn(this.localidades, p.loc)) q.loc = p.loc;
      return q;
    });
    // Las dos puntas siempre son paradas.
    puntos[0].nombre ??= 'Inicio';
    puntos.at(-1).nombre ??= 'Final';
    const numero = Math.max(0, ...[...this.base.values(), ...this.propios.values()].map((x) => x.numero ?? 0)) + 1;
    const r = { id: `p-${nuevoId()}`, numero, nombre, prueba: true, puntos };
    if (d.trazo != null) {
      exigir(Array.isArray(d.trazo) && d.trazo.length >= 2 && d.trazo.length <= 5000, 'Trazo no válido.');
      r.trazo = d.trazo.map((p) => { coordenada(p?.[0], p?.[1]); return [p[0], p[1]]; });
    }
    const armado = armarRecorrido(r, this.localidades);
    exigir(armado.linea.largo >= 0.2 && armado.linea.largo <= 500, 'El recorrido debe medir entre 200 metros y 500 km.');
    this.propios.set(r.id, r); this.armados.set(r.id, armado);
    return r.id;
  }

  #flotaPrueba(cantidad) {
    exigir(Number.isInteger(cantidad) && cantidad >= 1 && cantidad <= 300, 'Elige entre 1 y 300 buses.');
    exigir(this.buses.size + cantidad <= REGLAS.maxBuses, `Hay un máximo de ${REGLAS.maxBuses} buses.`);
    const rs = [...this.base.values(), ...this.armados.values()];
    const usados = new Set([...this.buses.values()].map((b) => b.numero));
    const porRecorrido = new Map();
    // Más buses donde el viaje es más largo; mínimo uno por recorrido si alcanza.
    const total = rs.reduce((s, r) => s + Math.sqrt(r.linea.largo), 0);
    const lista = rs.map((r) => ({ r, cuota: Math.sqrt(r.linea.largo) / total * cantidad, n: 0 }));
    for (let i = 0; i < cantidad; i++) lista.reduce((a, b) => (b.cuota - b.n > a.cuota - a.n ? b : a)).n++;
    let numero = 1;
    for (const { r, n } of lista) for (let i = 0; i < n; i++) {
      while (usados.has(String(numero))) numero++;
      usados.add(String(numero));
      const k = porRecorrido.get(r.id) ?? 0;
      porRecorrido.set(r.id, k + 1);
      const id = nuevoId();
      this.buses.set(id, { id, numero: String(numero), patente: '', empresa: 'Bus de prueba', recorrido: r.id, prueba: true, codigo: nuevoCodigo(), desfase: (k + 0.35) / n });
    }
  }

  /* ---- GPS ---- */

  busDeCodigo(codigo) {
    const c = plano(codigo).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const bus = c.length === 8 && [...this.buses.values()].find((b) => b.codigo.replace('-', '') === c);
    exigir(bus, 'Ese código no es de ningún bus.');
    return bus;
  }

  /** Señal del teléfono del chofer. */
  posicionChofer({ codigo, lat, lon }, ahora) {
    const bus = this.busDeCodigo(codigo);
    exigir(!bus.prueba, 'Ese es un bus de prueba. Cámbialo a bus real en Administrar.');
    coordenada(lat, lon);
    this.#mover(bus, lat, lon, ahora, 'chofer');
    return { numero: bus.numero, empresa: bus.empresa, recorrido: this.recorrido(bus.recorrido).nombre };
  }

  /** Señal de alguien a bordo: solo cuenta si el chofer no está transmitiendo. */
  posicionPasajero({ bus: id, lat, lon }, sesion, ahora) {
    sesionValida(sesion);
    const bus = this.buses.get(id);
    exigir(bus && !bus.prueba, 'Ese bus no recibe ubicación.');
    coordenada(lat, lon);
    const p = proyectar(this.recorrido(bus.recorrido).linea, lat, lon);
    exigir(p.lejos <= this.#tolerancia(bus), 'Estás lejos del recorrido de este bus.');
    const lista = (this.pasajeros.get(id) ?? []).filter((x) => x.sesion !== sesion && ahora - x.t < 2 * MIN).slice(-99);
    lista.push({ sesion, km: p.km, t: ahora });
    this.pasajeros.set(id, lista);
    const actual = this.posiciones.get(id);
    if (actual?.fuente === 'chofer' && ahora - actual.t < VIVO_SEG * 1000) return;
    const kms = lista.map((x) => x.km).sort((a, b) => a - b);
    const [la, lo] = puntoEnKm(this.recorrido(bus.recorrido).linea, kms[(kms.length - 1) >> 1]); // mediana: uno solo no mueve el bus
    this.#mover(bus, la, lo, ahora, 'pasajeros', lista.length);
  }

  #tolerancia(bus) { return this.recorrido(bus.recorrido).trazo ? REGLAS.lejosKm : REGLAS.lejosSinTrazoKm; }

  #mover(bus, lat, lon, ahora, fuente, personas = 0) {
    const previo = this.posiciones.get(bus.id);
    const posible = (p) => { const d = distanciaKm([p.lat, p.lon], [lat, lon]); return d < 0.5 || d / (Math.max(1, ahora - p.t) / 3_600_000) <= REGLAS.velocidadMaxKmh; };
    // Lo que dijo un pasajero nunca frena al chofer. Y si el GPS del chofer partió mal,
    // tres señales seguidas que calzan entre sí valen más que la posición anterior.
    if (previo && !(fuente === 'chofer' && previo.fuente !== 'chofer') && !posible(previo)) {
      const s = this.saltos.get(bus.id);
      const n = fuente === 'chofer' ? (s && posible(s) ? s.n + 1 : 1) : 0;
      if (n) this.saltos.set(bus.id, { lat, lon, t: ahora, n });
      exigir(n >= 3, 'La ubicación saltó demasiado rápido.');
    }
    if (fuente === 'chofer') this.saltos.delete(bus.id);
    const { km, lejos } = proyectar(this.recorrido(bus.recorrido).linea, lat, lon);
    // El sentido cambia solo con 150 m de avance, para que el error del GPS no lo dé vuelta.
    let { sentido = 0, ancla = km } = previo ?? {};
    if (Math.abs(km - ancla) >= 0.15) { sentido = Math.sign(km - ancla); ancla = km; }
    this.posiciones.set(bus.id, { lat, lon, km, fuera: lejos > this.#tolerancia(bus), sentido, ancla, t: ahora, fuente, personas });
  }

  /* ---- Comunidad ---- */

  avisarOcupacion({ bus, valor }, ahora) {
    exigir(this.buses.has(bus), 'Ese bus no existe.');
    exigir(['lleno', 'asientos'].includes(valor), 'Aviso no válido.');
    this.ocupacion.set(bus, { valor, t: ahora });
  }

  avisar({ tipo, lat, lon }, sesion, ahora) {
    exigir(Object.hasOwn(TIPOS_AVISO, plano(tipo)), 'Tipo de aviso no válido.');
    coordenada(lat, lon); sesionValida(sesion);
    this.#limpiar(ahora);
    for (const x of this.avisos.values()) if (x.tipo === tipo && distanciaKm([x.lat, x.lon], [lat, lon]) < 1) return this.votar(x.id, true, sesion, ahora);
    exigir(this.#enZona(lat, lon), 'Ese lugar queda lejos de los recorridos.');
    exigir([...this.avisos.values()].filter((x) => x.autor === sesion).length < REGLAS.avisosPorPersona, 'Ya tienes muchos avisos activos.');
    if (this.avisos.size >= REGLAS.maxAvisos) { // lleno: sale el menos confirmado, y entre iguales el más viejo
      const [sobra] = [...this.avisos.values()].sort((a, b) => a.votos.size - b.votos.size || a.t - b.t);
      this.avisos.delete(sobra.id);
    }
    const id = String(this.siguiente++);
    this.avisos.set(id, { id, tipo, lat, lon, t: ahora, autor: sesion, votos: new Map([[sesion, true]]) });
    return id;
  }

  #enZona(lat, lon) {
    const cerca = (p) => distanciaKm([p.lat, p.lon], [lat, lon]) <= REGLAS.zonaKm;
    return Object.values(this.localidades).some(cerca) || [...this.propios.values()].some((r) => r.puntos.some(cerca));
  }

  votar(id, vigente, sesion, ahora) {
    const x = this.avisos.get(id);
    exigir(x, 'Ese aviso ya no está.');
    exigir(typeof vigente === 'boolean', 'Voto no válido.'); sesionValida(sesion);
    exigir(x.votos.has(sesion) || x.votos.size < 500, 'Ese aviso ya tiene muchos votos.');
    x.votos.set(sesion, vigente);
    if (vigente) x.t = ahora;
    const si = [...x.votos.values()].filter(Boolean).length;
    if (si === 0 || x.votos.size - 2 * si >= REGLAS.votosParaBorrar) this.avisos.delete(id);
    return id;
  }

  #limpiar(ahora) {
    for (const [id, x] of this.avisos) if (ahora - x.t > REGLAS.avisoDuraMin * MIN) this.avisos.delete(id);
    for (const [id, x] of this.ocupacion) if (ahora - x.t > REGLAS.ocupacionDuraMin * MIN) this.ocupacion.delete(id);
    for (const [id, l] of this.pasajeros) if (l.every((x) => ahora - x.t > 2 * MIN)) this.pasajeros.delete(id);
  }

  #avisosPublicos() {
    return [...this.avisos.values()].map(({ votos, autor, ...x }) => ({ ...x, confirman: [...votos.values()].filter(Boolean).length }));
  }

  /** Solo lo que cambia a cada rato, para quien ya tiene los buses y recorridos de esta versión. */
  vivo(ahora) {
    this.#limpiar(ahora);
    const vivo = {};
    for (const [id, { ancla, ...p }] of this.posiciones) vivo[id] = { posicion: p, ocupacion: null };
    for (const [id, o] of this.ocupacion) (vivo[id] ??= { posicion: null }).ocupacion = o;
    return { ahora, vivo, avisos: this.#avisosPublicos() };
  }

  /** Lo que ve cualquiera: sin códigos de chofer ni sesiones. Con admin = true agrega los códigos. */
  estado(ahora, admin = false) {
    this.#limpiar(ahora);
    return {
      ahora, sim: this.sim,
      recorridos: [...this.propios.values()],
      buses: [...this.buses.values()].map(({ codigo, ...b }) => {
        const { ancla, ...posicion } = this.posiciones.get(b.id) ?? {};
        return { ...b, posicion: posicion.t ? posicion : null, ocupacion: this.ocupacion.get(b.id) ?? null, ...(admin ? { codigo } : {}) };
      }),
      avisos: this.#avisosPublicos(),
    };
  }
}
