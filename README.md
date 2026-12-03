# Pedidos e Inventario: reintentos idempotentes

Pedidos recibe `POST /pedidos` con JSON `{ "sku": "BURGOS-USB", "cantidad": 5 }` y el encabezado opcional `Idempotency-Key: burgos-001`. Si no se proporciona o está vacío, genera una clave propia. Para recuperar un pedido tras un error es necesario volver a enviar la misma clave y los mismos datos.

- Una reserva se intenta hasta tres veces, únicamente ante `UNAVAILABLE` o `DEADLINE_EXCEEDED`. Todos los intentos llevan la misma clave.
- Una repetición de un pedido terminado devuelve el mismo JSON con `201` y `Idempotent-Replayed: true`.
- Una clave ya utilizada con otro SKU o cantidad devuelve `422`. Inventario responde `ALREADY_EXISTS` si el conflicto se descubre allí.
- Una solicitud con una clave que se está procesando devuelve `409` sin contactar a Inventario.

Los pedidos, claves, reservas y stock están en memoria: se pierden al reiniciar el servicio correspondiente. Para conservar la garantía entre reinicios se necesita almacenamiento persistente y transacciones compartidas; este ejemplo no implementa esa persistencia.

## Ejecución local

En cada carpeta (`inventario` y `pedidos`), ejecutar `npm ci`, `npm run build` y `npm start`. Inventario escucha HTTP en `3001` y gRPC en `50051`; Pedidos escucha HTTP en `3000`. El stock inicial incluye 25 unidades de `BURGOS-USB`.

Para provocar respuestas lentas después de registrar la reserva, usar `POST http://localhost:3001/caos?lentas=3`. También se acepta JSON `{ "lentas": 3 }`. Cada respuesta lenta tarda 3000 ms por defecto; Pedidos espera 2000 ms por intento. Se puede desactivar con `lentas=0`. Ajustes opcionales: `CAOS_RETARDO_MS`, `RETARDO_MS`, `TIMEOUT_MS` e `INVENTARIO_GRPC`.

Para verificar la secuencia automáticamente, compilar ambos servicios y ejecutar `node tests/idempotencia.cjs` desde la raíz. La prueba usa los puertos 13000, 13001 y 15051 y no modifica los servicios de los puertos habituales.

## Docker Compose

Ejecutar `docker compose up --build -d`. El protocolo está incluido en ambas imágenes y Pedidos usa `INVENTARIO_GRPC=inventario:50051`. Enviar primero un pedido normal, pausar con `docker compose pause inventario`, enviar otro con una clave nueva y ejecutar `docker compose unpause inventario` tras cinco segundos. Si hubo error, repetir con la misma clave. Consultar `GET /stock/BURGOS-USB` y `docker compose logs inventario`.
