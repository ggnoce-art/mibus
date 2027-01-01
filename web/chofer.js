// Transmite el GPS del teléfono del chofer cada 10 segundos.
const $ = (id) => document.getElementById(id);
let vigia = null, bloqueo = null, ultimo = 0, enviando = false, ultimoOk = 0;

const error = (txt) => { $('error').textContent = txt ?? ''; $('error').hidden = !txt; };

async function pantallaEncendida() {
  try { bloqueo = await navigator.wakeLock?.request('screen'); } catch { /* algunos teléfonos no dejan */ }
}
document.addEventListener('visibilitychange', () => { if (vigia != null && document.visibilityState === 'visible') pantallaEncendida(); });

function parar(txt) {
  if (vigia != null) navigator.geolocation.clearWatch(vigia);
  vigia = null;
  bloqueo?.release().catch(() => {}); bloqueo = null;
  $('activo').hidden = true; $('form').hidden = false;
  error(txt);
}

async function enviar({ coords, timestamp }) {
  if (enviando || coords.accuracy > 200 || Date.now() - timestamp > 30_000 || Date.now() - ultimo < 10_000) return;
  enviando = true; ultimo = Date.now();
  try {
    const r = await fetch(new URL('api/chofer', import.meta.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ codigo: $('codigo').value, lat: coords.latitude, lon: coords.longitude }) });
    const x = await r.json().catch(() => ({}));
    if (vigia == null) return;
    if (r.ok) {
      ultimoOk = Date.now(); error();
      $('bus').textContent = `Bus ${x.numero}, ${x.recorrido}`;
    } else if (/código|bus de prueba/.test(x.error ?? '')) parar(x.error);
    else error(x.error ?? 'El servidor no respondió bien.');
  } catch { if (vigia != null) error('Sin internet. Sigue transmitiendo solo cuando vuelva la señal.'); }
  finally { enviando = false; }
}

setInterval(() => {
  if (vigia == null || !ultimoOk) return;
  const s = Math.round((Date.now() - ultimoOk) / 1000);
  $('senal').textContent = s < 30 ? 'Transmitiendo. Los pasajeros ven tu bus.' : `Última señal enviada hace ${s < 90 ? `${s} segundos` : `${Math.round(s / 60)} minutos`}.`;
  $('senal').classList.toggle('ok', s < 30);
}, 1000);

$('form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  error();
  if (!navigator.geolocation) return error('Este navegador no entrega la ubicación.');
  ultimo = ultimoOk = 0;
  $('bus').textContent = ''; $('senal').textContent = 'Buscando señal de GPS…'; $('senal').classList.remove('ok');
  $('form').hidden = true; $('activo').hidden = false;
  vigia = navigator.geolocation.watchPosition(enviar, (e) => {
    if (e.code === 1) parar('Falta el permiso de ubicación. Actívalo en el navegador y prueba de nuevo.');
    else error('Buscando señal de GPS…');
  }, { enableHighAccuracy: true, maximumAge: 5000 });
  pantallaEncendida();
});
$('parar').addEventListener('click', () => parar());
// El enlace que entrega Administrar trae el código después de #, que no se envía al servidor.
if (/^#[A-Z0-9-]{8,9}$/i.test(location.hash)) $('codigo').value = location.hash.slice(1);
