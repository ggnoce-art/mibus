// Muestra la app dentro de un teléfono y guarda correcciones marcadas encima, en este navegador.
const $ = (id) => document.getElementById(id);
const leer = (k, x) => { try { return JSON.parse(localStorage.getItem(k)) ?? x; } catch { return x; } };
const guardar = (k, x) => { try { localStorage.setItem(k, JSON.stringify(x)); } catch { /* sin almacenamiento */ } };

let { t: tamano = '390x844', m: modo = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } = leer('mibus-revisar', {});
let notas = leer('mibus-correcciones', []), punto = null, previa = '';
const nombreDe = (grupo, valor) => grupo.querySelector(`[data-t="${valor}"], [data-m="${valor}"]`)?.textContent ?? valor;
const doc = () => { try { return $('app').contentDocument; } catch { return null; } };

function vestir() {
  const [w, h] = tamano.split('x').map(Number), caja = $('escenario');
  $('marco').style.width = `${w}px`; $('marco').style.height = `${h}px`;
  $('marco').style.scale = Math.min(1, (caja.clientHeight - 32) / (h + 24), (caja.clientWidth - 24) / (w + 24));
  for (const b of $('tamano').children) b.setAttribute('aria-pressed', b.dataset.t === tamano);
  for (const b of $('modo').children) b.setAttribute('aria-pressed', b.dataset.m === modo);
  if (doc()?.documentElement) doc().documentElement.dataset.theme = modo;
  guardar('mibus-revisar', { t: tamano, m: modo });
}

/** Nombre de la pantalla que se está viendo, para saber a qué se refiere cada corrección. */
function pantalla() {
  const d = doc();
  if (!d?.getElementById('ingreso')) return '';
  if (d.getElementById('ingreso').open) return 'Portada';
  if (d.getElementById('dialogo-aviso').open) return 'Avisar';
  if (!d.getElementById('elegir').hidden) return d.getElementById('elegir-titulo').textContent;
  return d.getElementById('volver') ? 'Detalle de un bus' : 'Lista de buses';
}
function pintarMarcas() {
  const p = pantalla(), firma = JSON.stringify([p, tamano, notas, punto]);
  if (firma === previa) return;
  previa = firma;
  $('capa').replaceChildren(...[...notas.map((n, i) => ({ ...n, i: i + 1 })), ...(punto ? [{ ...punto, i: notas.length + 1 }] : [])].filter((n) => n.pantalla === p).map((n) => {
    const s = document.createElement('span');
    s.textContent = n.i; s.style.left = `${n.x * 100}%`; s.style.top = `${n.y * 100}%`;
    return s;
  }));
}
function pintarNotas() {
  $('cuenta').textContent = notas.length ? `Correcciones (${notas.length})` : 'Correcciones';
  $('vacio').hidden = notas.length > 0;
  $('notas').hidden = $('copiar').hidden = !notas.length;
  $('notas').replaceChildren(...notas.map((n, i) => {
    const li = document.createElement('li'), num = document.createElement('i'), div = document.createElement('div'), p = document.createElement('p'), s = document.createElement('small'), b = document.createElement('button');
    num.textContent = i + 1; p.textContent = n.texto; s.textContent = lugarDe(n);
    b.type = 'button'; b.className = 'texto'; b.textContent = 'Borrar'; b.dataset.borrar = i; b.setAttribute('aria-label', `Borrar la corrección ${i + 1}`);
    div.append(p, s); li.append(num, div, b);
    return li;
  }));
  guardar('mibus-correcciones', notas);
  pintarMarcas();
}
const lugarDe = (n) => `${n.pantalla}${n.que ? `, en "${n.que}"` : ''}`;
function marcando(si) {
  document.body.classList.toggle('marcando', si);
  $('marcar').setAttribute('aria-pressed', si);
  $('marcar').textContent = si ? 'Toca el lugar en el teléfono' : 'Marcar una corrección';
}
function cerrarNota() { punto = null; $('nueva').hidden = true; $('marcar').hidden = false; marcando(false); pintarMarcas(); }

$('tamano').addEventListener('click', (ev) => { if (ev.target.dataset.t) { tamano = ev.target.dataset.t; vestir(); pintarMarcas(); } });
$('modo').addEventListener('click', (ev) => { if (ev.target.dataset.m) { modo = ev.target.dataset.m; vestir(); } });
$('marcar').addEventListener('click', () => { $('aviso').textContent = ''; marcando(!document.body.classList.contains('marcando')); });
$('capa').addEventListener('click', (ev) => {
  const r = $('capa').getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height, [w, h] = tamano.split('x');
  const el = doc()?.elementFromPoint(x * w, y * h), cerca = el?.closest('button, li, a, h1, h2, h3, p, select, input, time') ?? el;
  const mapa = el?.closest('#mapa') && !el.closest('.leaflet-marker-icon');
  const que = mapa ? 'Mapa' : (cerca?.innerText || cerca?.getAttribute?.('aria-label') || cerca?.placeholder || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  punto = { x, y, que, pantalla: pantalla(), telefono: nombreDe($('tamano'), tamano), modo: nombreDe($('modo'), modo) };
  marcando(false);
  $('marcar').hidden = true; $('nueva').hidden = false;
  $('donde').textContent = lugarDe(punto); $('texto').value = ''; $('texto').focus();
  pintarMarcas();
});
$('cancelar').addEventListener('click', cerrarNota);
$('nueva').addEventListener('submit', (ev) => { ev.preventDefault(); const texto = $('texto').value.trim(); if (!texto) return; notas.push({ ...punto, texto }); cerrarNota(); pintarNotas(); });
$('notas').addEventListener('click', (ev) => { const i = ev.target.dataset.borrar; if (i != null) { notas.splice(i, 1); pintarNotas(); } });
$('copiar').addEventListener('click', async () => {
  const txt = `Correcciones para MiBus\n${notas.map((n, i) => `${i + 1}. ${n.texto}\n   (${lugarDe(n)}; ${n.telefono}, modo ${n.modo.toLowerCase()}; a ${Math.round(n.x * 100)}% del borde izquierdo y ${Math.round(n.y * 100)}% desde arriba)`).join('\n')}`;
  try { await navigator.clipboard.writeText(txt); $('aviso').textContent = 'Copiadas. Pégalas en el chat con Claude.'; }
  catch { $('aviso').textContent = 'El navegador no dejó copiar. Selecciona el texto de la lista y cópialo.'; }
});
addEventListener('keydown', (ev) => { if (ev.key === 'Escape') cerrarNota(); });
addEventListener('resize', vestir);
$('app').addEventListener('load', vestir);
vestir(); pintarNotas();
setInterval(pintarMarcas, 400);
