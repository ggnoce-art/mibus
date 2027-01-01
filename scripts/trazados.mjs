// Cambia las líneas rectas de red.json por trazados que siguen los caminos, con un servidor OSRM.
// Uso: node scripts/trazados.mjs [url]      (por defecto, el servidor público de demostración)
// Los trazados son © colaboradores de OpenStreetMap (ODbL). Revísalos en el mapa antes de publicarlos:
// OSRM elige el camino más rápido, que no siempre es el del bus.
import { readFile, writeFile } from 'node:fs/promises';

const url = process.argv[2] ?? 'https://router.project-osrm.org';
const archivo = new URL('../web/datos/red.json', import.meta.url);
const red = JSON.parse(await readFile(archivo, 'utf8'));
for (const r of red.recorridos) {
  const puntos = r.paradas.map((id) => `${red.localidades[id].lon},${red.localidades[id].lat}`).join(';');
  const j = await (await fetch(`${url}/route/v1/driving/${puntos}?overview=full&geometries=geojson&continue_straight=false`)).json();
  if (j.code !== 'Ok') throw new Error(`${r.id}: ${j.message ?? j.code}`);
  let previo = null;
  const l = j.routes[0].geometry.coordinates;
  r.trazo = l.filter((p, i) => { // un punto cada unos 50 m basta
    const ok = !previo || i === l.length - 1 || Math.hypot((p[0] - previo[0]) * 89_000, (p[1] - previo[1]) * 111_000) > 50;
    if (ok) previo = p;
    return ok;
  }).map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]);
  console.log(`${r.nombre}: ${(j.routes[0].distance / 1000).toFixed(1)} km`);
  j.routes[0].legs.forEach((t, i) => { // un tramo mucho más largo que la línea recta suele ser un punto mal ubicado
    const [a, b] = [r.paradas[i], r.paradas[i + 1]].map((id) => red.localidades[id]);
    const recta = Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 89), km = t.distance / 1000;
    if (km > 2 * recta + 2) console.log(`  revisar ${a.nombre} - ${b.nombre}: ${km.toFixed(1)} km por camino, ${recta.toFixed(1)} en línea recta`);
  });
  await new Promise((ok) => setTimeout(ok, 1100)); // el servidor público pide un pedido por segundo
}
// Cada recorrido en dos líneas, para que los cambios se lean bien en GitHub.
const { localidades, recorridos, ...resto } = red;
await writeFile(archivo, `{
${Object.entries(resto).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}
 "localidades": {
${Object.entries(localidades).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}
 },
 "recorridos": [
${recorridos.map(({ trazo, ...r }) => `  ${JSON.stringify(r).slice(0, -1)},\n   "trazo": ${JSON.stringify(trazo)}}`).join(',\n')}
 ]
}
`);
