# Apartados (B5)

Solo para negocios en modo `fashion`. En `candy` y `ledger` el servidor responde **400 `APARTADOS_NOT_AVAILABLE_FOR_MODE`** en todas las rutas `/v1/layaways*`, y la app muestra el aviso de modo en `/apartados`.

Un apartado separa prendas con un abono inicial y se entrega cuando el cliente termina de pagar. **No es una deuda**: nunca aparece en fiado, en «Por cobrar» ni en los saldos de los clientes.

## Modelo

- Migración `20261213160000_b5_layaways`, solo aditiva: enums nuevos (`LayawayStatus`, `LayawayPaymentKind`, `LayawayEventKind`), valores nuevos en `CashMoveKind` (`apartado`, `apartado_reembolso`) y en `SequenceKind` (`layaway`), y tablas nuevas `layaways`, `layaway_lines`, `layaway_payments`, `layaway_events`. No modifica ninguna fila existente.
- Número propio por negocio (secuencia del negocio) con el prefijo del negocio y 4 dígitos, como los códigos de clientes: `DC-AP-0001` en los negocios que ya existían y `SG-AP-0001` en los nuevos. El prefijo queda guardado en el apartado.
- `created_business_date` (día del negocio en que se creó) es **fijo** y define el color del apartado para siempre: `colorIndex = díasDesdeEpoch(fecha) mod 7`, con 0 = jueves (1 viernes … 6 miércoles). Util compartida: `backend/src/shared/day-color.ts` y `src/domain/day-color/day-color.ts` (copias idénticas, con test de sincronía). La paleta y la leyenda (B6) están en [COLORES.md](COLORES.md): la tarjeta lleva franja de 4 px, chip de 2 letras («Lu») y «Creado Lun 14 dic»; el color usa siempre `createdBusinessDate`.
- Fecha límite opcional, sin multa. Dinero en COP entero.
- Clientes: `customerName` obligatorio, `phone` opcional, `customerId` opcional (solo enlaza; nunca crea deuda).

## Estados

Guardados: **Activo**, **Listo**, **Entregado**, **Cancelado**. Derivados en el panel (nunca guardados): **Pendiente de pago** (saldo > 0) y **Pagado pendiente de entrega** (saldo 0, sin entregar).

| Acción | Desde | Regla |
|---|---|---|
| Crear | — | abono inicial > 0 y ≤ total; stock **disponible** suficiente |
| Abonar | Activo, Listo | 0 < abono ≤ saldo |
| Marcar listo | Activo | no exige saldo 0; repetir no cambia nada |
| Entregar | Activo, Listo | **saldo 0** (si no, 409 `LAYAWAY_BALANCE_DUE` «Falta $ X · Abona el saldo para entregar.») |
| Cancelar | Activo, Listo | reembolso explícito de $ 0 a lo pagado; si se retiene algo, motivo obligatorio |

Entregado o cancelado → cualquier acción responde 409 `LAYAWAY_NOT_OPEN` («Este apartado ya fue entregado.» / «Este apartado está cancelado.»).

## Stock reservado

- **Calculado, nunca guardado**: Σ cantidades de las líneas de los apartados Activos y Listos, por variante (o por producto si no tiene variantes).
- El stock (producto y variante) **no baja** hasta Entregar.
- Disponible = stock − reservado. Lo usan la venta rápida (tallas y cantidades), las tarjetas del inventario visual («Disponible 1 · 2 apartadas») y el servidor:
  - **Venta** (`POST /v1/sales`): después de descontar, lo que queda tiene que cubrir lo reservado; si no, 409 `INSUFFICIENT_STOCK` «Camisa lino (S · Crudo): hay 2 apartadas. Disponible para vender: 0.» y no se guarda nada.
  - **Crear apartado**: 409 `INSUFFICIENT_STOCK` «Solo hay N disponibles de …».
  - Todo bajo el candado del negocio, así una venta y un apartado simultáneos no toman la misma unidad.
- `GET /v1/products` y `GET /v1/products/:id` devuelven `reserved` en el producto y en cada variante.
- Cancelar o entregar libera la reserva.
- **La reserva se respeta en todo el inventario** (decisión 7), bajo el mismo candado del negocio, con 409 `STOCK_RESERVED` («Camisa lino: hay 2 apartadas. …») sin cambiar nada:
  - **Baja / ajuste** (`POST /products/:id/shrink`): no puede dejar disponible < 0, ni en la variante ni en el producto.
  - **Quitar una talla** con unidades apartadas, o **archivar el producto** con apartados activos.
  - **Repartir el stock por tallas** cuando hay apartados del producto hechos antes de que tuviera tallas (sus unidades quedarían sin talla).
  - Un apartado y una baja o un archivado simultáneos: gana uno solo y el disponible nunca queda negativo.

## Dinero

- El **abono inicial y los abonos son dinero recibido** el día que entran: un movimiento de caja `apartado` (entrada) por cada uno, con su método, ligado a la caja como cualquier cobro. Efectivo entra al esperado de caja; Nequi a su renglón; **Transferencia es informativa** (nunca caja), igual que en B3.
- **No son venta**: no suman VENTAS ni GANANCIA hasta Entregar.
- **Entregar** crea la venta (líneas con su variante, costo promedio del momento, número de venta y comprobante interno) en una sola transacción: baja el stock del producto y de la variante, con movimientos de stock `sale`. La venta queda pagada (`amountReceived = total`) **sin ningún** movimiento de caja nuevo: el dinero ya entró con los abonos. La venta guarda un solo método (el modelo no admite varios), el que más dinero trajo, pero las métricas por método salen siempre de los abonos reales, nunca del método de la venta.
- **Anular la venta de un apartado entregado** usa el plan de anulación de siempre: el stock vuelve a la variante y el dinero sale repartido por método según los abonos originales (Jefecito): un movimiento `reverso` por cada método (Efectivo / Nequi / Transferencia) por lo que ese método recibió neto, así ningún método queda negativo por esto. Si antes hubo devoluciones parciales de esa venta, sale solo lo que falta a cada método, así que tras devolución + anulación cada método queda en neto 0.
- **Devolución parcial de la venta de un apartado con varios métodos** (BUG-60-1): el reembolso se reparte con la misma regla de la anulación: primero el método de la venta, luego Efectivo → Nequi → Transferencia, sin pasar nunca de lo que a cada método le queda neto (abonos menos devoluciones anteriores). Ejemplo: abonos 30.000 Efectivo / 45.000 Nequi / 25.000 Transferencia, venta en Nequi, devolución de 50.000 → sale 45.000 por Nequi y 5.000 por Efectivo; la anulación posterior saca 25.000 Efectivo y 25.000 Transferencia. El reparto queda guardado (tabla `sale_return_refunds`, una fila por método; `sale_returns.method` sigue guardando el primer método por compatibilidad), la API lo devuelve como `refunds: [{ method, amount }]` y el detalle de la venta dice «Reembolso $ 45.000 Nequi + $ 5.000 Efectivo» (BUG-61-1). El apartado **sigue Entregado** y muestra la anulación (`saleVoid: { reversalId, number }` en la respuesta; «Venta anulada · SG-R-…» en el detalle).
- **Cancelar** guarda una fila de reembolso (también si es $ 0) y, si el reembolso es > 0, **exactamente un** movimiento `apartado_reembolso` (salida) con su método. Lo retenido queda guardado (`retainedAmount` + motivo) y en el historial. Los pagos nunca se borran.

### Métricas (GET /v1/stats)

| Métrica | Apartados |
|---|---|
| VENTAS | la venta de Entregar, el día de la entrega |
| DINERO RECIBIDO (`recibido`) | abonos del período − reembolsos; la venta de Entregar **no** vuelve a sumar. Nuevo campo `recibidoApartados` (parte de `recibido`) |
| `recibidoEfectivo/Nequi/Transferencia` | movimientos `apartado` (entrada) − `apartado_reembolso` (salida) por método |
| GANANCIA | solo al entregar (precio − costo promedio) |
| CAJA | por método según los movimientos; Transferencia nunca |
| FIADO / Por cobrar | nunca |
| VALOR INVENTARIO | baja solo al entregar |
| STOCK BAJO (`stockBajo`) | en moda, por variante con `modesConfig.fashion.lowStockThreshold` (2 por defecto): cuenta productos con alguna talla ≤ umbral o todas agotadas. Dulces sigue con `stock ≤ lowStockAt` |

## Solo en línea

No hay cola offline para crear, abonar, entregar ni cancelar. Sin conexión la app muestra «Los apartados necesitan conexión» y deja las acciones visibles pero deshabilitadas. El servidor rechaza `X-Offline-Replay` con 409 `LAYAWAY_ONLINE_ONLY`.

## Idempotencia

- Crear, abonar, entregar y cancelar llevan `Idempotency-Key`. La misma llave con los mismos datos devuelve el mismo resultado; con otros datos → 422 `IDEMPOTENCY_MISMATCH`. En cancelar, "los mismos datos" son todos los campos del cuerpo: monto del reembolso, método y motivo de retención (aunque el motivo o el método no se guarden porque no aplican).
- Entregar: la misma llave devuelve la misma venta (también en paralelo); otra llave después de entregado → 409 `LAYAWAY_NOT_OPEN`. Varias entregas simultáneas crean **una** sola venta.

## API

| Método | Ruta | Llave | Cuerpo / notas |
|---|---|---|---|
| GET | `/v1/layaways?status=activo\|listo\|entregado\|cancelado\|all` | — | lista (más recientes primero) |
| GET | `/v1/layaways/:id` | — | detalle con `lines`, `payments`, `events` |
| POST | `/v1/layaways` | sí | `{ customerName, phone?, customerId?, dueDate?, note?, lines: [{ productId, variantId?, qty, unitPrice? }], deposit: { amount, method } }` |
| POST | `/v1/layaways/:id/payments` | sí | `{ amount, method }` |
| POST | `/v1/layaways/:id/ready` | — | sin cuerpo |
| POST | `/v1/layaways/:id/deliver` | sí | sin cuerpo; responde el apartado + `sale: { id, number }` |
| POST | `/v1/layaways/:id/cancel` | sí | `{ refundAmount, refundMethod?, retainReason? }` |

Respuesta: `{ id, number, status, customerName, phone, createdBusinessDate, colorIndex, dueDate, total, paid, balance, refunded, retained, retainReason, saleId, lines, payments, events, … }`.

## App

- `/apartados`: chips de filtro (Activos por defecto, Listos, Pendiente de pago, Pagado pendiente de entrega, Entregados, Cancelados, Todos), búsqueda por nombre/teléfono/número y tarjetas con franja y chip del día, número, cliente, prendas, barra «Pagó $ X de $ Y» y saldo. Estado vacío «Aún no hay apartados» con «Crear desde Vender».
- Detalle: Cliente, Artículos, Resumen, Pagos (Abono inicial / Abono / Reembolso), Historial; acciones Abonar, Marcar listo, Entregar (deshabilitado con «Falta $ X · Abona el saldo para entregar» mientras haya saldo) y Cancelar en dos pasos (reembolso, por defecto $ 0, y método → resumen «Reembolso $ X · Retenido $ Y» con motivo si se retiene algo).
- Inicio de moda: tarjeta **«Apartados activos»** con el saldo pendiente y cuántos apartados hay (Activos + Listos), que lleva a `/apartados`. Si no se pudo leer, la tarjeta no aparece (nunca un $ 0 falso). Dulces y libreta no la tienen.
- Venta rápida: botón **Apartar** (solo en línea) que convierte el carrito en apartado con nombre, teléfono opcional, abono inicial con método y fecha límite opcional.
- El borrado de datos del negocio también borra los apartados.

## Devolver: vista previa del reparto (B4.2)

Antes de confirmar, la pantalla Devolver de una venta que vino de un apartado con pagos mixtos muestra «Reembolso por método» (p. ej. «$ 45.000 Nequi + $ 5.000 Efectivo»). Sale de `GET /v1/sales/:id/refund-preview?amount=N`, que usa la misma función que la devolución real y nunca supera lo que le queda a cada método. Ver `CATALOGO.md`.
