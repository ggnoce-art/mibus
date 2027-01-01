// De dónde salen los buses. Con servidor usa la API. Sin servidor corre una demo
// dentro del navegador, con la misma central, y guarda lo que crees en este navegador.
import { Central } from './motor/central.js';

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
  clave = leer('mibus-clave', 'sessionStorage');
  ahora() { return Date.now() + this.#desfase; }
  async #pedir(ruta, { cuerpo, admin } = {}) {
    const r = await fetch(`api/${ruta}`, {
      method: cuerpo ? 'POST' : 'GET', body: cuerpo && JSON.stringify(cuerpo),
      headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(admin ? { authorization: `Bearer ${encodeURIComponent(this.clave ?? '')}` } : {}) },
    });
    const x = await r.json().catch(() => null);
    if (r.status === 401) this.salir();
    if (!r.ok || !x) throw new Error(x?.error ?? 'El servidor no respondió bien.');
    return x;
  }
  async estado() {
    const e = await this.#pedir(this.clave ? 'admin' : 'estado', { admin: !!this.clave });
    if (!Number.isFinite(e.ahora)) throw new Error('Respuesta no válida.');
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

class FuenteDemo {
  demo = true;
  esAdmin = true;
  #sesion = sesion();
  constructor(red) {
    let guardado = null;
    try { guardado = JSON.parse(leer('mibus-demo')); } catch { /* se parte de cero */ }
    try { this.central = new Central(red, guardado); } catch { guardado = null; this.central = new Central(red); }
    const c = this.central, t = Date.now();
    if (!guardado) {
      c.administrar('flota-prueba', { cantidad: 100 }, t);
      c.administrar('velocidad', { factor: 10 }, t);
      this.#guardar();
    }
    const cerca = red.localidades['las-arboledas'];
    c.votar(c.avisar({ tipo: 'taco', lat: cerca.lat, lon: cerca.lon }, 'ejemplo-a', t - 9 * 60_000), true, 'ejemplo-b', t - 4 * 60_000);
  }
  #guardar() { poner('mibus-demo', JSON.stringify(this.central.guardable())); }
  ahora() { return Date.now(); }
  async estado() { return structuredClone(this.central.estado(this.ahora(), true)); }
  async administrar(accion, d = {}) { const id = this.central.administrar(accion, structuredClone(d), this.ahora()); this.#guardar(); return id; }
  async abordo(d) { this.central.posicionPasajero(d, this.#sesion, this.ahora()); }
  async ocupacion(d) { this.central.avisarOcupacion(d, this.ahora()); }
  async avisar(d) { this.central.avisar(d, this.#sesion, this.ahora()); }
  async votar(id, vigente) { this.central.votar(id, vigente, this.#sesion, this.ahora()); }
}

export async function crearFuente(red) {
  const api = new FuenteApi();
  try {
    await api.estado();
    poner('mibus-servidor', '1');
    return api;
  } catch { // en un sitio con servidor, una caída no debe disfrazarse de demo
    return leer('mibus-servidor') === '1' ? api : new FuenteDemo(red);
  }
}
