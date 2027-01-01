// Sección Administrar: ingreso de buses, recorridos de prueba y flota simulada.
import { FACTORES } from './motor/central.js';
import { colorDe, salidasDelDia } from './motor/red.js';

export function crearAdmin({ red, fuente, esc, recorridos, estado, enviar, refrescar, decir, verBus, dibujo, figura, figuraLinea }) {
  let pestana = 'buses', pidiendoLlave = false, publicando = false, editando = null, colorPropio = false, filtro = '', confirmar = null;
  let nuevo = null; // recorrido en creación: { nombre, puntos, trazo }
  const orden = (a, b) => a.numero.localeCompare(b.numero, 'es', { numeric: true });
  const opciones = (elegido) => recorridos().map((r) => `<option value="${esc(r.id)}" ${r.id === elegido ? 'selected' : ''}>${esc(r.numero)}. ${esc(r.nombre)}${r.prueba ? ' (de prueba)' : ''}</option>`).join('');

  /** Los borrados piden un segundo toque sobre el mismo botón. */
  const borrar = (clave, txt, seguro) => `<button type="button" class="plano ${confirmar === clave ? 'peligro' : ''}" id="b-${esc(clave)}" data-borrar="${esc(clave)}">${confirmar === clave ? seguro : txt}</button>`;

  const colorRec = (id) => { const r = recorridos().find((x) => x.id === id); return r ? colorDe(r) : '#1450c8'; };

  function formBus() {
    const b = editando === 'nuevo' ? { numero: '', patente: '', empresa: '', recorrido: '', prueba: fuente.demo } : estado().buses.find((x) => x.id === editando);
    if (!b) { editando = null; return ''; }
    const empresas = [...new Set(red.recorridos.flatMap((r) => r.empresas))].sort((x, y) => x.localeCompare(y, 'es'));
    return `<form id="form-bus" class="ficha">
      <h3>${editando === 'nuevo' ? 'Nuevo bus' : `Bus ${esc(b.numero)}`}</h3>
      <div class="dos"><div><label for="numero">Número</label><input id="numero" maxlength="6" required value="${esc(b.numero)}"></div>
      <div><label for="patente">Patente</label><input id="patente" maxlength="9" autocapitalize="characters" value="${esc(b.patente)}" placeholder="BCDF34"></div></div>
      <label for="empresa">Empresa</label><input id="empresa" list="empresas" maxlength="60" required value="${esc(b.empresa)}"><datalist id="empresas">${empresas.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <label for="recorrido">Recorrido</label><select id="recorrido" required><option value="">Elige uno</option>${opciones(b.recorrido)}</select>
      <label for="color">Color del bus</label><input id="color" type="color" value="${esc(b.color ?? colorRec(b.recorrido))}"><p class="nota">Si no lo cambias, usa el de su recorrido.</p>
      <fieldset><legend>Cómo se mueve en el mapa</legend>
        <label class="opcion"><input type="radio" name="modo" id="modo-prueba" value="prueba" ${b.prueba ? 'checked' : ''}><span>De prueba<small>Recorre la ruta solo, sin GPS</small></span></label>
        <label class="opcion"><input type="radio" name="modo" id="modo-real" value="real" ${b.prueba ? '' : 'checked'}><span>Real<small>Con el teléfono del chofer. Necesita patente</small></span></label>
      </fieldset>
      <div class="acciones"><button type="button" class="plano" id="cancelar" data-cancelar>Cancelar</button><button class="fuerte" id="guardar-bus">Guardar</button></div>
      ${editando === 'nuevo' ? '' : `<div class="acciones"><button type="button" class="plano" id="ver-${esc(b.id)}" data-ver="${esc(b.id)}">Ver en el mapa</button>${borrar(b.id, 'Borrar', 'Sí, borrar')}</div>`}</form>`;
  }

  function buses() {
    const todos = estado().buses.sort(orden), q = filtro.toLowerCase();
    const nombre = Object.fromEntries(recorridos().map((r) => [r.id, r.nombre]));
    const pruebas = todos.filter((b) => b.prueba).length;
    const ver = todos.filter((b) => `${b.numero} ${b.patente} ${b.empresa} ${nombre[b.recorrido]}`.toLowerCase().includes(q));
    return `<h2>${todos.length} ${todos.length === 1 ? 'bus' : 'buses'}</h2><p class="nota">${todos.length - pruebas} ${todos.length - pruebas === 1 ? 'real' : 'reales'} y ${pruebas} de prueba.</p>
      ${editando ? formBus() : '<button type="button" class="fuerte ancho" id="nuevo-bus" data-nuevo-bus>Ingresar un bus</button>'}
      <div class="ficha"><h3>Flota de prueba</h3>
        <div class="linea"><label for="cantidad">Agregar</label><input id="cantidad" type="number" min="1" max="300" value="100"><button type="button" class="plano" id="flota" data-flota>buses de prueba</button></div>
        ${pruebas ? `<div class="linea"><span id="t-vel">Velocidad</span><div class="grupo" role="group" aria-labelledby="t-vel">${FACTORES.map((f) => `<button type="button" id="vel-${f}" data-factor="${f}" aria-pressed="${estado().sim.factor === f}">${f === 1 ? 'Real' : `×${f}`}</button>`).join('')}</div></div>
        ${borrar('pruebas', 'Borrar los buses de prueba', `Sí, borrar ${pruebas} buses`)}` : ''}
      </div>
      <label for="filtro" class="solo-lector">Buscar bus</label><input id="filtro" type="search" placeholder="Buscar" value="${esc(filtro)}">
      <ul class="lista" id="lista-buses">${ver.slice(0, 60).map((b) => `<li>${figura(b)}<div><b>Bus ${esc(b.numero)}</b> ${esc(nombre[b.recorrido] ?? '')}<small>${esc([b.empresa, b.patente].filter(Boolean).join(', '))}${b.prueba && b.empresa !== 'Bus de prueba' ? ', de prueba' : ''}</small>
        ${b.prueba || fuente.demo ? '' : `<small>Código del chofer: <code>${esc(b.codigo)}</code>${`. <a href="chofer.html#${esc(b.codigo)}" target="_blank" rel="noopener">Abrir para el chofer</a>`}</small>`}</div>
        <button type="button" class="texto" id="editar-${esc(b.id)}" data-editar="${esc(b.id)}" aria-label="Editar bus ${esc(b.numero)}">Editar</button></li>`).join('')}</ul>
      ${ver.length > 60 ? `<p class="nota">Hay ${ver.length - 60} más. Usa el buscador.</p>` : ''}
      ${fuente.demo ? '<p class="nota">Los buses reales aparecerán en el mapa cuando MiBus tenga un servidor que reciba el GPS de los choferes.</p>' : ''}`;
  }

  function creador() {
    const n = nuevo.puntos.length;
    return `<h2>Crear recorrido de prueba</h2>
      <p class="nota">Toca el mapa para ir marcando el camino, en orden. Si tocas una localidad, queda como parada con su nombre.</p>
      <div class="ficha"><label for="nombre-rec">Nombre</label><input id="nombre-rec" maxlength="60" value="${esc(nuevo.nombre)}" placeholder="Por ejemplo, San Carlos a Las Dunas">
      <ol class="puntos">${nuevo.puntos.map((p, i) => `<li><label for="pto-${i}" class="solo-lector">Nombre del punto ${i + 1}</label><input id="pto-${i}" data-punto="${i}" maxlength="40" value="${esc(p.nombre ?? '')}" placeholder="${i === 0 ? 'Inicio' : i === n - 1 ? 'Final' : 'Punto de paso, sin parada'}"><button type="button" class="plano" id="quitar-${i}" data-quitar="${i}" aria-label="Quitar punto ${i + 1}">Quitar</button></li>`).join('')}</ol>
      ${n ? '' : '<p class="nota">Todavía no hay puntos.</p>'}
      ${dibujo.conCalles() && n >= 2 ? `<button type="button" class="plano" id="ajustar" data-ajustar>${nuevo.trazo ? 'Trazo ajustado a los caminos' : 'Ajustar a los caminos'}</button>` : ''}
      <div class="linea"><label for="con-buses">Partir con</label><input id="con-buses" type="number" min="0" max="20" value="${nuevo.buses}"><span>buses de prueba</span></div>
      <div class="acciones"><button type="button" class="plano" id="dejar" data-dejar>Cancelar</button><button type="button" class="fuerte" id="guardar-rec" data-guardar-rec>Guardar recorrido</button></div></div>`;
  }

  function rutas() {
    if (nuevo) return creador();
    const cuenta = {};
    for (const b of estado().buses) cuenta[b.recorrido] = (cuenta[b.recorrido] ?? 0) + 1;
    const cuantos = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
    const fila = (r) => `<li>${figuraLinea(r)}<div><b>${esc(r.nombre)}</b><small>${Math.round(r.linea.largo)} km, ${cuantos(cuenta[r.id] ?? 0, 'bus', 'buses')}${r.prueba ? '' : `, ${cuantos(salidasDelDia(r, 'semana').length, 'salida', 'salidas')}`}</small></div>
      <span class="botonera"><button type="button" class="texto" id="mostrar-${esc(r.id)}" aria-label="Ver ${esc(r.nombre)} en el mapa" data-mostrar="${esc(r.id)}">Ver</button>${r.prueba ? borrar(`r-${r.id}`, 'Borrar', 'Sí, borrar con sus buses') : ''}</span></li>`;
    const propios = recorridos().filter((r) => r.prueba);
    return `<h2>Recorridos</h2><button type="button" class="fuerte ancho" id="nuevo-rec" data-nuevo-rec>Crear recorrido de prueba</button>${dibujo.solo() ? '<button type="button" class="plano ancho" id="todas" data-todas>Ver todas las líneas en el mapa</button>' : ''}
      <h3>De prueba</h3>${propios.length ? `<ul class="lista">${propios.map(fila).join('')}</ul>` : '<p class="nota">Aún no creas ninguno.</p>'}
      <h3>Desde San Carlos</h3><ul class="lista">${recorridos().filter((r) => !r.prueba).map(fila).join('')}</ul><p class="nota">Salidas por día, de lunes a viernes.</p>`;
  }

  /** Sin servidor, los cambios quedan como borrador hasta publicarlos en GitHub. */
  function publicacion() {
    if (!fuente.demo) return '';
    if (pidiendoLlave) return `<form id="form-llave" class="ficha"><h3>Llave para publicar</h3>
      <p class="nota">Es un permiso de GitHub que solo sirve para cambiar MiBus. Se crea una vez:</p>
      <ol class="pasos"><li>Abre <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">esta página de GitHub</a>.</li><li>Ponle un nombre y una fecha de vencimiento.</li><li>En "Repository access", elige "Only select repositories" y marca <b>mibus</b>.</li><li>En "Permissions", agrega <b>Contents</b> con "Read and write".</li><li>Créala, cópiala y pégala aquí.</li></ol>
      <label for="llave">Llave</label><input id="llave" type="password" autocomplete="off" spellcheck="false" required>
      <label class="opcion"><input type="checkbox" id="recordar"><span>Recordar en este computador<small>No lo marques en uno compartido</small></span></label>
      <div class="acciones"><button type="button" class="plano" id="sin-llave" data-sin-llave>Cancelar</button><button class="fuerte" id="con-llave">Publicar</button></div></form>`;
    if (!fuente.sucio) return '<p class="estado-pub">La página principal está al día</p>';
    return `<div class="ficha"><h3>Tienes cambios sin publicar</h3><p class="nota">Los pasajeros siguen viendo la versión anterior.</p>
      <div class="acciones"><button type="button" class="plano ${confirmar === 'descartar' ? 'peligro' : ''}" id="descartar" data-descartar>${confirmar === 'descartar' ? 'Sí, descartar' : 'Descartar'}</button><button type="button" class="fuerte" id="publicar" data-publicar ${publicando ? 'disabled' : ''}>${publicando ? 'Publicando…' : 'Publicar'}</button></div></div>`;
  }
  async function publicar(llave, recordar) {
    publicando = true; refrescar();
    await enviar(async () => {
      try { await fuente.publicar(llave, recordar); pidiendoLlave = false; }
      catch (e) { if (e.sinLlave) pidiendoLlave = true; throw e; }
      finally { publicando = false; }
    }, 'Publicado. En uno o dos minutos lo ven todos los pasajeros.');
  }

  const html = () => (!fuente.esAdmin ? '' : `${publicacion()}<div class="grupo pestanas" role="group" aria-label="Qué administrar"><button type="button" id="p-buses" data-pestana="buses" aria-pressed="${pestana === 'buses'}">Buses</button><button type="button" id="p-rutas" data-pestana="rutas" aria-pressed="${pestana === 'rutas'}">Recorridos</button></div>
    ${pestana === 'buses' ? buses() : rutas()}`);

  const redibujar = () => { dibujo.mostrar(nuevo); refrescar(); };

  async function ajustar() {
    try {
      const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${nuevo.puntos.map((p) => `${p.lon},${p.lat}`).join(';')}?overview=full&geometries=geojson`);
      const j = await r.json();
      if (j.code !== 'Ok') throw new Error();
      let l = j.routes[0].geometry.coordinates.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]);
      const paso = Math.ceil(l.length / 2000);
      l = l.filter((_, i) => i % paso === 0 || i === l.length - 1);
      nuevo.trazo = l;
      redibujar();
    } catch { decir('No se pudo ajustar a los caminos. El recorrido queda en líneas rectas.'); }
  }

  async function clic(d) {
    const previo = confirmar;
    if (!d.borrar) confirmar = null;
    if ('publicar' in d) { if (fuente.llave) await publicar(); else { pidiendoLlave = true; refrescar(); document.getElementById('llave')?.focus(); } return; }
    if ('sinLlave' in d) { pidiendoLlave = false; refrescar(); return; }
    if ('descartar' in d) {
      if (previo !== 'descartar') { confirmar = 'descartar'; refrescar(); return; }
      editando = null;
      await enviar(() => fuente.descartar(), 'Volviste a la versión publicada.');
      return;
    }
    if (d.pestana) { pestana = d.pestana; editando = null; nuevo = null; redibujar(); }
    else if ('nuevoBus' in d) { editando = 'nuevo'; colorPropio = false; refrescar(); document.getElementById('numero')?.focus(); }
    else if (d.editar) { editando = d.editar; colorPropio = !!estado().buses.find((b) => b.id === editando)?.color; refrescar(); document.getElementById('form-bus')?.scrollIntoView({ block: 'nearest' }); document.getElementById('numero')?.focus(); }
    else if ('cancelar' in d) { editando = null; refrescar(); }
    else if ('flota' in d) { const n = Number(document.getElementById('cantidad').value); await enviar(() => fuente.administrar('flota-prueba', { cantidad: n }), `Listo, hay ${n} buses de prueba más en el mapa.`); }
    else if (d.factor) await enviar(() => fuente.administrar('velocidad', { factor: Number(d.factor) }));
    else if (d.ver) verBus(d.ver);
    else if (d.mostrar) { dibujo.encuadrar(d.mostrar); refrescar(); }
    else if ('todas' in d) { dibujo.todas(); refrescar(); }
    else if (d.borrar) {
      if (previo !== d.borrar) { confirmar = d.borrar; refrescar(); return; }
      confirmar = null;
      const k = d.borrar;
      if (k === 'pruebas') await enviar(() => fuente.administrar('borrar-pruebas'), 'Buses de prueba borrados.');
      else if (k.startsWith('r-')) await enviar(() => fuente.administrar('borrar-recorrido', { id: k.slice(2) }), 'Recorrido borrado.');
      else await enviar(() => fuente.administrar('borrar-bus', { id: k }), 'Bus borrado.');
      editando = null; refrescar();
    } else if ('nuevoRec' in d) { nuevo = { nombre: '', puntos: [], trazo: null, buses: 2 }; redibujar(); dibujo.irAlMapa(); }
    else if ('dejar' in d) { nuevo = null; redibujar(); }
    else if (d.quitar) { nuevo.puntos.splice(Number(d.quitar), 1); nuevo.trazo = null; redibujar(); }
    else if ('ajustar' in d) await ajustar();
    else if ('guardarRec' in d) {
      const { nombre, puntos, trazo, buses: n } = nuevo;
      let id;
      const ok = await enviar(async () => {
        if (!Number.isInteger(n) || n < 0 || n > 20) throw new Error('Elige entre 0 y 20 buses de prueba.');
        id = await fuente.administrar('guardar-recorrido', { nombre, puntos, trazo });
        const usados = estado().buses.map((b) => Number(b.numero)).filter(Number.isFinite);
        let numero = Math.max(0, ...usados);
        for (let i = 0; i < n; i++) await fuente.administrar('guardar-bus', { numero: String(++numero), empresa: 'Bus de prueba', recorrido: id, prueba: true });
      }, n ? `Recorrido creado, con ${n} ${n === 1 ? 'bus' : 'buses'} andando.` : 'Recorrido creado.');
      if (ok || id) { nuevo = null; redibujar(); dibujo.encuadrar(id); }
    }
  }

  async function guardar(form) {
    const v = (id) => document.getElementById(id).value;
    if (form.id === 'form-llave') { await publicar(v('llave').trim(), document.getElementById('recordar').checked); return; }
    const d = { numero: v('numero'), patente: v('patente'), empresa: v('empresa'), recorrido: v('recorrido'), prueba: document.getElementById('modo-prueba').checked, color: colorPropio ? v('color') : null };
    if (editando !== 'nuevo') d.id = editando;
    let id;
    const ok = await enviar(async () => { id = await fuente.administrar('guardar-bus', d); }, d.prueba ? `Bus ${d.numero} guardado. Ya va en el mapa.` : `Bus ${d.numero} guardado.${fuente.demo ? '' : ' Entrégale al chofer su código, está en la lista.'}`);
    if (ok) { editando = null; filtro = d.numero; refrescar(); }
  }

  function escribir(el) { // devuelve true si hay que repintar
    if (el.id === 'color') colorPropio = true;
    if (el.id === 'recorrido' && !colorPropio) document.getElementById('color').value = colorRec(el.value);
    if (el.id === 'filtro') { filtro = el.value; return true; }
    if (el.id === 'nombre-rec') nuevo.nombre = el.value;
    if (el.id === 'con-buses') nuevo.buses = el.value === '' ? NaN : Number(el.value);
    if (el.dataset.punto) { nuevo.puntos[Number(el.dataset.punto)].nombre = el.value; dibujo.mostrar(nuevo); }
    return false;
  }

  return {
    html, clic, guardar, escribir,
    get creando() { return !!nuevo; },
    agregarPunto(p) { nuevo.puntos.push(p); nuevo.trazo = null; redibujar(); },
    salir() { nuevo = null; editando = null; confirmar = null; dibujo.mostrar(null); },
  };
}
