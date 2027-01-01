# MiBus

*by Isha’s*

Los buses rurales de San Carlos, Ñuble, en vivo en el mapa. El chofer transmite con su teléfono, la gente ve por dónde viene su bus y puede avisar si viene lleno o si hay un taco.

Beta con 18 recorridos y 59 destinos. Trae un simulador para probar con 100 buses o más sin salir a la calle.

> Proyecto independiente. No tiene relación con las empresas de buses, con Red Regional, con la Municipalidad de San Carlos ni con el Ministerio de Transportes.

- **[MiBus](https://ggnoce-art.github.io/mibus/)**: la página de los pasajeros. Los buses son de prueba.
- **[Central](https://ggnoce-art.github.io/mibus/central/)**: la página aparte donde se ingresan los buses y recorridos que ven todos.
- **[En el teléfono](https://ggnoce-art.github.io/mibus/telefono/)**: la app dentro de un teléfono, para revisarla desde el computador y marcar correcciones.

## Partir

Necesitas Node 22 o superior. No hay nada que instalar.

```bash
CLAVE_ADMIN=elige-una npm start     # http://localhost:3000
npm test
```

En Windows (PowerShell): `$env:CLAVE_ADMIN="elige-una"; npm start`. Si no defines la clave, se crea una y aparece en la consola.

Los pasajeros usan `http://localhost:3000`. Los buses se administran en `http://localhost:3000/central/`, con esa clave.

La carpeta `web/` también funciona sola, sin servidor: muestra los buses de `web/datos/flota.json`.

## Publicar

- **Sin servidor:** se publica sola en GitHub Pages con cada cambio en `web/`. La Central guarda los cambios como borrador en el navegador y, al tocar **Publicar**, escribe `web/datos/flota.json` en este repositorio. Para eso pide un token de GitHub de alcance limitado (solo este repositorio, permiso Contents). Si haces un fork, cambia `REPO` en `web/fuente.js`. Aquí no hay GPS de choferes.
- **Con servidor:** choferes con GPS en vivo. Necesita un hosting con Node 22 o Docker, HTTPS y disco permanente. Define `CLAVE_ADMIN` y `ARCHIVO_DATOS` (una ruta dentro de ese disco), y `TRAS_PROXY` si el hosting pone un proxy delante (ver Variables). Usa una sola instancia. El archivo `render.yaml` lo deja configurado para [Render](https://render.com).

Las dos se pueden instalar como app desde el navegador.

## Ingresar buses

- **De prueba:** recorren la ruta solos. Se pueden acelerar ×10 o ×30.
- **Reales:** necesitan patente. Cada uno recibe un código. El chofer entra a la Central, toca **Soy chofer**, lo escribe y su teléfono transmite cada 10 segundos.

El GPS de los teléfonos solo funciona si el sitio está en HTTPS (o en `localhost`). El código es una llave: quien lo tenga puede mover ese bus.

Cada bus se ve con el número y el color de su línea (`numero` y `color` en `red.json`), salvo que elijas otro color al ingresarlo. Los números son provisorios, no oficiales.

## Elegir un paradero

Al entrar se ve solo el mapa con los destinos principales. Al tocar una zona se acerca y aparecen los paraderos; al elegir uno, los 4 buses que llegan primero. Lo demás (más buses, una sola línea, horarios) se abre si la persona quiere.

Al tocar **Estoy en** o **Voy a** se abre el mapa con los terminales y paraderos. También se puede tocar cualquier punto de un camino. Una línea cuenta como que pasa por un lugar si su camino queda a menos de 150 metros, aunque no lo tenga entre sus paradas.

## Crear recorridos de prueba

En **Central > Recorridos**, toca el mapa para marcar el camino. "Ajustar a los caminos" usa el servidor público de OSRM, así que le envía esos puntos.

## Estructura

```
web/
  motor/geo.js       medir y proyectar sobre una línea
  motor/red.js       recorridos, horarios, simulador y dónde va cada bus
  motor/central.js   buses, GPS, avisos y todas las validaciones
  datos/red.json     localidades, recorridos y horarios  <- lo más fácil de mejorar
  datos/flota.json   buses publicados desde la Central
  index.html app.js  página de los pasajeros
  central/           página de administración y de choferes
  admin.js chofer.js lo que hace la Central
  fuente.js          con servidor o con flota.json
servidor/index.js    API y archivos, solo módulos de Node
scripts/trazados.mjs trazados por los caminos
pruebas/
```

El simulador no envía datos: la posición de un bus de prueba se calcula a partir de la hora, por eso todos ven lo mismo.

## API

| Método | Ruta | Cuerpo |
|---|---|---|
| GET | `/api/estado` | Buses con su última posición, recorridos creados y avisos. Con `?v=` (la `v` de la respuesta anterior) llega solo lo que se mueve |
| GET | `/api/salud` | Para que el hosting sepa que está vivo |
| POST | `/api/chofer` | `{codigo, lat, lon}`. Sirve también para conectar un GPS instalado en el bus |
| POST | `/api/abordo` | `{bus, lat, lon, sesion}` |
| POST | `/api/ocupacion` | `{bus, valor: "lleno"\|"asientos"}` |
| POST | `/api/avisos` | `{tipo: "taco"\|"accidente"\|"corte", lat, lon, sesion}` |
| POST | `/api/votos` | `{id, vigente: true\|false, sesion}` |
| GET, POST | `/api/admin` | Con `Authorization: Bearer <CLAVE_ADMIN>`. Acciones: `guardar-bus`, `borrar-bus`, `guardar-recorrido`, `borrar-recorrido`, `flota-prueba`, `borrar-pruebas`, `velocidad` |

Variables: `PORT`, `CLAVE_ADMIN`, `ARCHIVO_DATOS` y `TRAS_PROXY` si hay un proxy propio delante: `1` si agrega la IP del visitante al final de `X-Forwarded-For`, `primero` si la pone al principio (Render).

## Seguridad y tráfico

`npm test` incluye los ataques que alguna vez funcionaron: adivinar la clave, mover un bus ajeno, inundar de avisos, votar muchas veces y mandar datos malformados. Si encuentras otro, abre un issue pidiendo contacto, sin publicar los detalles.

Para medir la carga, solo contra un servidor tuyo: `node scripts/carga.mjs http://localhost:3000 2000 30`. En un computador de 2 núcleos, compartidos con el simulador, respondió a 10.000 usuarios sin fallas: la mitad en 0,1 segundos y el 95% en menos de 1.

## Límites de esta beta

- **Los horarios pueden estar viejos.** Vienen de un [documento municipal sin fecha](https://www.sancarlos.cl/pdf/tto-HorarioBuses.pdf). Hay que confirmarlos en los terminales.
- **Los recorridos siguen los caminos, pero no están verificados.** OSRM elige la ruta más rápida entre localidades, que puede no ser la del bus. Para recalcularlos: Actions > "Ajustar recorridos a los caminos", o `node scripts/trazados.mjs`.
- Las localidades sin coordenadas encontradas aparecen como texto ("También por…"), no en el mapa. El orden de las paradas se dedujo del listado municipal y del mapa.
- Los minutos suponen 40 km/h (50 a Chillán) y 40 segundos por parada. Hay que medirlos.
- Buses y recorridos se guardan en un archivo; posiciones y avisos viven en memoria. Funciona con un solo proceso.
- Una sola clave de administración para todos.
- La página del chofer deja de transmitir si se bloquea el teléfono.

## Próximos pasos

1. Trazados y horarios confirmados con las empresas.
2. Piloto con 2 o 3 buses de una empresa.
3. App del chofer con GPS en segundo plano (por ejemplo con Capacitor).
4. Usuarios por empresa, cada una con sus buses.
5. Base de datos, historial y tiempos medidos por tramo.
6. Exportar GTFS y GTFS-RT.

## Licencias

Código: [MIT](LICENSE). Mapa y coordenadas: © colaboradores de OpenStreetMap (ODbL), con apoyo de Wikipedia y GeoNames. Leaflet: BSD-2. Letra Inter: SIL OFL 1.1 (en iPhone y Mac se usa la del sistema).

El servidor público de mapas de OpenStreetMap es para uso liviano. Con mucho público hay que contratar otro o instalar uno propio (`TESELAS` en `web/app.js`).

¿Quieres ayudar? Lee [CONTRIBUTING.md](CONTRIBUTING.md) y [PRIVACIDAD.md](PRIVACIDAD.md).
