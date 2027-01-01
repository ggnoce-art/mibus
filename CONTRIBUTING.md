# Cómo ayudar

## Sin programar

Avísanos de horarios, paradas y empresas con la plantilla "Corregir un horario". Una foto del horario publicado en el terminal sirve mucho.

## Agregar o corregir un recorrido

Edita `web/datos/red.json`:

```json
{
  "id": "agua-buena",
  "numero": 11,
  "nombre": "Agua Buena",
  "paradas": ["san-carlos", "agua-buena"],
  "empresas": ["Buses Andrades"],
  "salidas": { "semana": ["12:00", "18:00"], "sabado": [], "domingo": [] },
  "tambienPasa": ["Montecillos"]
}
```

Las paradas van en orden y tienen que existir en `localidades`, con su latitud y longitud. No inventes coordenadas: si no la encuentras, deja el nombre en `tambienPasa`. En el pull request cuenta de dónde salió el dato y cuándo.

## Código

1. Haz un fork y una rama.
2. `npm run dev` para trabajar y `npm test` antes de enviar.
3. Abre un pull request que explique qué cambia para quien espera el bus.

Acuerdos:

- Sin dependencias ni compilación mientras se pueda. Si propones una, explica por qué.
- El cálculo va en `web/motor/`, sin tocar la pantalla, y con pruebas.
- Nunca mostrar un bus de prueba o una señal vieja como si fuera en vivo.
- No copiar logos de las empresas ni sacar datos de sistemas privados sin permiso.
- No agregar datos personales a los aportes. Revisa `PRIVACIDAD.md`.

## Trato

Respeto con todos, sin ataques personales ni discriminación. Quien mantiene el repositorio puede cerrar discusiones o bloquear cuentas.

## Fallas de seguridad

No las publiques en un issue. Usa "Report a vulnerability" en la pestaña Security de GitHub.
