// Geometría de recorridos: una línea de puntos [lat, lon] medida en km.
const RAD = Math.PI / 180;

export function distanciaKm(a, b) {
  const dLat = (b[0] - a[0]) * RAD, dLon = (b[1] - a[1]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export function crearLinea(puntos) {
  const km = [0];
  for (let i = 1; i < puntos.length; i++) km.push(km[i - 1] + distanciaKm(puntos[i - 1], puntos[i]));
  return { puntos, km, largo: km.at(-1) };
}

export function puntoEnKm(l, km) {
  const k = Math.max(0, Math.min(l.largo, km));
  let i = 1;
  while (i < l.km.length - 1 && l.km[i] < k) i++;
  const f = (k - l.km[i - 1]) / (l.km[i] - l.km[i - 1] || 1), a = l.puntos[i - 1], b = l.puntos[i];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** Punto de la línea más cercano a una coordenada. lejos = distancia en km. */
export function proyectar(l, lat, lon) {
  const cos = Math.cos(lat * RAD);
  let mejor = { km: 0, lejos: Infinity };
  for (let i = 1; i < l.puntos.length; i++) {
    const a = l.puntos[i - 1], b = l.puntos[i];
    const dx = (b[1] - a[1]) * cos, dy = b[0] - a[0];
    const f = Math.max(0, Math.min(1, ((lon - a[1]) * cos * dx + (lat - a[0]) * dy) / (dx * dx + dy * dy || 1)));
    const lejos = distanciaKm([lat, lon], [a[0] + dy * f, a[1] + (b[1] - a[1]) * f]);
    if (lejos < mejor.lejos) mejor = { km: l.km[i - 1] + (l.km[i] - l.km[i - 1]) * f, lejos };
  }
  return mejor;
}
