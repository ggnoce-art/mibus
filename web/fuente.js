// De dónde salen los buses.
//  - Con servidor: la API, con GPS de choferes.
//  - Sin servidor: datos/flota.json, el archivo que publica la Central. Los buses de prueba
//    se mueven solos y los avisos de la gente quedan en cada navegador.
import { Central } from './motor/central.js';

export const REPO = { nombre: 'ggnoce-art/mibus', rama: 'main', archivo: 'web/datos/flota.json' };

const leer = (k, donde = 'localStorage') => { try { return globalThis[donde].getItem(k); } catch { return null; } };
const poner = (k, v, donde = 'localStorage') => { try { if (v == null) globalThis[donde].removeItem(k); else globalThis[donde].setItem(k, v); } catch { /* sin almacenamiento */ } };

function sesion() { // dura lo que dura la pestaña: no sirve para seguir a nadie entre días
  const s = leer('mibus-sesion', 'sessionStorage') ?? Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  poner('mibus-sesion', s, 'sessionStorage');
  return s;
}

class FuenteApi {
  demo = false;
  #sesion = sesion();
  #desfase = 0;
  #base = null; // última respuesta completa
  constructor(central) { this.central = central; this.clave = central ? leer('mibus-clave', 'sessionStorage') : null; }
  ahora() { return Date.now() + this.#desfase; }
  async #pedir(ruta, { cuerpo, admin } = {}) {
    const r = await fetch(new URL(`api/${ruta}`, import.meta.url), {
      method: cuerpo ? 'POST' : 'GET', body: cuerpo && JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(15_000),
      headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(admin ? { authorization: `Bearer ${encodeURIComponent(this.clave ?? '')}` } : {}) },
    });
    const x = await r.json().catch(() => null);
    if (r.status === 401) this.salir();
    if (!r.ok || !x) throw Object.assign(new Error(x?.error ?? 'El servidor no respondió bien.'), { ocupado: !!x?.error && (r.status === 429 || r.status >= 500) });
    return x;
  }
  async estado() {
    let e = await this.#pedir(this.clave ? 'admin' : `estado${this.#base ? `?v=${this.#base.v}` : ''}`, { admin: !!this.clave });
    if (!Number.isFinite(e.ahora)) throw new Error('Respuesta no válida.');
    if (e.vivo) { // los buses son los mismos de antes: solo llegó lo que se mueve
      const { vivo, ...resto } = e, { buses, ...base } = this.#base;
      e = { ...base, ...resto, buses: buses.map((b) => ({ ...b, ...(vivo[b.id] ?? { posicion: null, ocupacion: null }) })) };
    } else if (e.v) this.#base = e;
    this.#desfase = e.ahora - Date.now(); // un teléfono con la hora mala no corre los buses
    return e;
  }
  get esAdmin() { return !!this.clave; }
  async entrar(clave) { this.clave = clave; await this.#pedir('admin', { admin: true }); poner('mibus-clave', clave, 'sessionStorage'); }
  salir() { this.clave = null; poner('mibus-clave', null, 'sessionStorage'); }
  administrar(accion, d = {}) { return this.#pedir('admin', { admin: true, cuerpo: { ...d, accion } }).then((x) => x.id); }
  abordo(d) { return this.#pedir('abordo', { cuerpo: { ...d, sesion: this.#sesion } }); }
  ocupacion(d) { return this.#pedir('ocupacion', { cuerpo: d }); }
  avisar(d) { return this.#pedir('avisos', { cuerpo: { ...d, sesion: this.#sesion } }); }
  votar(id, vigente) { return this.#pedir('votos', { cuerpo: { id, vigente, sesion: this.#sesion } }); }
}

/** Trae lo publicado. El número cambia cada minuto para no recibir una copia vieja. */
async function traerFlota() {
  const r = await fetch(new URL(`datos/flota.json?t=${Math.floor(Date.now() / 60_000)}`, import.meta.url));
  if (!r.ok) throw new Error('No se pudo leer la lista de buses.');
  return r.json();
}
const aBase64 = (txt) => btoa(Array.from(new TextEncoder().encode(txt), (b) => String.fromCharCode(b)).join(''));

class FuenteArchivo {
  demo = true;
  sucio = false; // hay cambios en la Central que no se han publicado
  #sesion = sesion();
  #revisado = Date.now();
  constructor(red, flota, central) {
    this.red = red; this.central = central; this.flota = flota;
    let borrador = null;
    if (central) try { borrador = JSON.parse(leer('mibus-borrador')); } catch { /* se parte de lo publicado */ }
    this.sucio = !!borrador;
    this.#cargar(borrador ?? flota);
    const cerca = red.localidades['las-arboledas'], t = Date.now();
    this.motor.votar(this.motor.avisar({ tipo: 'taco', lat: cerca.lat, lon: cerca.lon }, 'ejemplo-a', t - 9 * 60_000), true, 'ejemplo-b', t - 4 * 60_000);
  }
  #cargar(datos) {
    const nuevo = new Central(this.red, structuredClone(datos));
    if (this.motor) { nuevo.avisos = this.motor.avisos; nuevo.siguiente = this.motor.siguiente; } // los avisos no se pierden al actualizar
    this.motor = nuevo;
  }
  get esAdmin() { return this.central; }
  get llave() { return leer('mibus-llave', 'sessionStorage') ?? leer('mibus-llave'); }
  ahora() { return Date.now(); }
  async estado() {
    if (Date.now() - this.#revisado > 60_000) {
      this.#revisado = Date.now();
      const f = await traerFlota().catch(() => null); // sin internet se sigue con lo que hay
      if (f && f.publicado > this.flota.publicado) { this.flota = f; if (!this.sucio) this.#cargar(f); }
    }
    return structuredClone(this.motor.estado(this.ahora(), this.central));
  }
  async administrar(accion, d = {}) {
    const id = this.motor.administrar(accion, structuredClone(d), this.ahora());
    this.sucio = true;
    poner('mibus-borrador', JSON.stringify(this.motor.guardable()));
    return id;
  }
  async descartar() { this.sucio = false; poner('mibus-borrador', null); this.#cargar(this.flota); }

  /** Guarda flota.json en GitHub, y con eso se vuelve a publicar la página principal. */
  async publicar(llave = this.llave, recordar = false) {
    const url = `https://api.github.com/repos/${REPO.nombre}/contents/${REPO.archivo}`;
    const headers = { authorization: `Bearer ${llave}`, accept: 'application/vnd.github+json' };
    const fallar = (msg, sinLlave = false) => { throw Object.assign(new Error(msg), { sinLlave }); };
    const revisar = (r) => {
      if (r.status === 401) { this.olvidarLlave(); fallar('GitHub no reconoce esa llave. Puede estar vencida o mal copiada.', true); }
      if (r.status === 403 || r.status === 404) { this.olvidarLlave(); fallar('La llave no tiene permiso para cambiar MiBus. Revisa el paso de "Contents".', true); }
      if (r.status === 409 || r.status === 422) fallar('Alguien más publicó recién. Intenta de nuevo.');
      if (!r.ok) fallar(`GitHub respondió con un error (${r.status}).`);
      return r.json();
    };
    const pedir = (x) => fetch(url + (x ? '' : `?ref=${REPO.rama}&t=${Date.now()}`), { ...x, headers }).catch(() => fallar('No hay conexión con GitHub.'));
    if (!/^[\w-]{20,}$/.test(llave ?? '')) fallar('Esa llave no parece completa.', true);
    const { sha } = await revisar(await pedir());
    const flota = { publicado: new Date().toISOString(), ...this.motor.publicable() };
    await revisar(await pedir({ method: 'PUT', body: JSON.stringify({ message: 'Actualiza buses y recorridos desde la Central', branch: REPO.rama, sha, content: aBase64(`${JSON.stringify(flota, null, 1)}\n`) }) }));
    poner('mibus-llave', llave, 'sessionStorage');
    if (recordar) poner('mibus-llave', llave);
    this.flota = flota; this.sucio = false;
    poner('mibus-borrador', null);
  }
  olvidarLlave() { poner('mibus-llave', null); poner('mibus-llave', null, 'sessionStorage'); }

  async abordo(d) { this.motor.posicionPasajero(d, this.#sesion, this.ahora()); }
  async ocupacion(d) { this.motor.avisarOcupacion(d, this.ahora()); }
  async avisar(d) { this.motor.avisar(d, this.#sesion, this.ahora()); }
  async votar(id, vigente) { this.motor.votar(id, vigente, this.#sesion, this.ahora()); }
}

export async function crearFuente(red, central = false) {
  const api = new FuenteApi(central);
  try {
    await api.estado();
    poner('mibus-servidor', '1');
    return api;
  } catch (err) { // en un sitio con servidor, una caída no debe disfrazarse de demo
    return err.ocupado || leer('mibus-servidor') === '1' ? api : new FuenteArchivo(red, await traerFlota(), central);
  }
}
