// Agrega la versión a cada archivo de la web (app.js?v=abc), para que nadie quede
// con una mezcla de archivos nuevos y viejos guardados en el navegador.
// Lo usa la publicación automática sobre una copia. Uso: node scripts/sellar.mjs CARPETA VERSION
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [carpeta, version] = process.argv.slice(2);
if (!carpeta || !/^[\w.-]+$/.test(version ?? '')) throw new Error('Uso: node scripts/sellar.mjs CARPETA VERSION');
const v = `?v=${version}`;
for (const f of await readdir(carpeta, { recursive: true })) {
  if (!/\.(js|html)$|^manifest\.json$/.test(f) || f.startsWith('vendor')) continue;
  const archivo = join(carpeta, f), antes = await readFile(archivo, 'utf8');
  const despues = antes
    .replace(/(from '\.{1,2}\/[\w/-]+\.js)'/g, `$1${v}'`)
    .replace(/(import\('\.\/[\w-]+\.js)'/g, `$1${v}'`)
    .replace(/new URL\('datos\/red\.json'/g, `new URL('datos/red.json${v}'`)
    .replace(/((?:src|href)(?:=|": )"(?:\.\.\/)?(?:vendor\/)?[\w-]+\.(?:js|css|svg|png|json))"/g, `$1${v}"`)
    .replace(/const CAJA = '[^']*'/, `const CAJA = 'mibus-${version}'`);
  if (despues !== antes) { await writeFile(archivo, despues); console.log('sellado', f); }
}
