# Qué pasa con la ubicación

**Pasajeros.** Se envía solo si tocas "Voy en este bus" y se deja de enviar al tocar "Detener" o cerrar la página. El servidor guarda en memoria el kilómetro del recorrido, no la coordenada, junto a una huella que no identifica a la persona. Deja de usarse a los 2 minutos. No se pide nombre, correo ni teléfono.

**Cerca de mí.** Tu ubicación se usa solo en tu teléfono para buscar el paradero más cercano. No se envía ni se guarda.

**Choferes.** Mientras transmiten, la ubicación del bus es pública. Se guarda solo la última, en memoria, y no hay historial. La empresa debe informar al chofer y usar esto solo durante el servicio. Los datos que se guardan son del bus, no del chofer.

**Avisos.** Se borran a los 45 minutos si nadie los confirma. Afuera se ve cuántas personas avisaron, no quiénes.

**Dirección IP.** Se usa por un minuto para limitar abusos. Para que nadie vote dos veces, cada aviso o señal de pasajero guarda en memoria una huella de la IP, que no permite recuperarla, cambia en cada reinicio y se borra con el aviso. El programa no registra la IP; el hosting o el proxy podrían hacerlo. Al ver el mapa, el navegador pide las imágenes a OpenStreetMap, que ve la IP y la zona consultada.

Quien publique una instancia es responsable de cumplir la ley chilena de protección de datos personales y de informar si cambia algo de esto.
