# Modos de negocio (B3)

VENTIKA es la plataforma; cada negocio tiene su propio nombre y logo, y también su propio modo.

Cada negocio tiene un modo que se elige en el registro y no cambia después. El modo decide qué navegación ve la persona y qué operaciones acepta el servidor. **El servidor es quien manda**: la app solo esconde lo que el modo no ofrece.

| Modo | Pestañas | Fiado / crédito | Inventario | Caja |
|---|---|---|---|---|
| `candy` (Dulcería) | Inicio · Ventas · Clientes · Inventario · Más (+ botón «Nueva venta») | Sí | Sí | Sí |
| `fashion` (Ropa y calzado) | Inicio · Inventario · Apartados · Más (+ botón circular Vender) | Sí | Sí | Sí |
| `ledger` (Registro de ingresos) | Inicio · Ingresos · Estadísticas · Más | No | No | No |

`candy` es la app de siempre, sin cambios. Si el dispositivo todavía no sabe el modo (primer arranque sin conexión), se muestra `candy`; el servidor igual rechaza lo que el modo no permite.

## Lo que rechaza el servidor

- **`ledger`**: ventas fiadas o parciales, usar saldo a favor, abonos, aplicar o devolver saldo, revisar pagos, conciliación de saldo y deudas iniciales. Responde **400 `CREDIT_NOT_AVAILABLE_FOR_MODE`** y no guarda nada.
- **`ledger`**: crear, editar, archivar, surtir o dar de baja productos, sus fotos, sus movimientos, las preparaciones y crear o editar proveedores. Responde **400 `INVENTORY_NOT_AVAILABLE_FOR_MODE`**. Leer productos y proveedores sigue permitido.
- **`candy`** y **`ledger`**: apartados (`/v1/layaways*`). Responde **400 `APARTADOS_NOT_AVAILABLE_FOR_MODE`** (B5).
- **`fashion`**: combos y preparaciones (`POST /v1/preparations`, y crear o cambiar un producto a `kind=combo`). Responde **400 `PREPARATIONS_NOT_AVAILABLE_FOR_MODE`** «Los combos y preparaciones solo están disponibles en modo Dulcería.». En `ledger` esas rutas responden `INVENTORY_NOT_AVAILABLE_FOR_MODE`; las preparaciones solo existen en `candy`.
- **`fashion`**: dar de baja con el motivo `me_lo_comi` («Me lo comí»). Responde **400 `VALIDATION`** «El motivo «Me lo comí» solo aplica en modo Dulcería.». En su lugar existe el motivo `adjust` («Ajuste»), que **exige una nota** («Escribe una nota explicando el ajuste.»).
- **Fuera de `fashion`**: las rutas del catálogo público (`/v1/business/public-catalog*`) responden **400 `VARIANTS_NOT_AVAILABLE_FOR_MODE`**.
- **`candy`**: igual que antes.

## Más, Inicio y pantallas por modo

- `fashion`: «Clientes» y «Ventas» (el historial) están en Más. Inicio muestra «Por cobrar» y «Fiados pendientes». La ficha del cliente ofrece abonos, deudas anteriores, historial de obligaciones y saldo a favor, con el mismo motor financiero de Dulcería.
- `ledger`: sin caja ni inventario en la navegación, en Inicio, en Más ni en Estadísticas. Si se entra por URL a una pantalla de caja o inventario, se ve un aviso «Este negocio no …» en lugar del formulario.
- `/apartados` solo existe en `fashion` y `/ingresos` solo en `ledger`; en otro modo se ve el mismo aviso honesto «Este negocio no …» (solo en la app; los guards del servidor llegan con sus bloques).
- Pantallas de bloques futuros (**Ingresos**) se muestran solo como un estado vacío honesto que dice qué viene. Sin datos de ejemplo.
- B5: **Apartados** ya existe en `fashion` (panel, detalle, «Apartar» desde Vender, stock reservado). Ver `APARTADOS.md`.
- B4: las **variantes** de talla/color ya existen en `fashion` (inventario visual y venta rápida). Ver `VARIANTES.md`.
- `fashion` (cierre del beta): **sin Combo ni «Preparar»** (el tipo «Combo para preparar» no aparece al crear un producto y la ficha no tiene «Preparar») y **sin «Me lo comí»**: la ficha ofrece **Ajuste**, Regalo y Perdido / dañado. Si se entra por URL a `/inventario/<id>/preparar` o `/inventario/<id>/me-lo-comi`, se ve el aviso «Este negocio no usa combos ni preparaciones» o ««Me lo comí» no aplica aquí» («Usa «Ajuste» para descontar unidades con explicación.»).
- `fashion`: en **Más → Compartir** hay dos pantallas que solo existen en este modo: **Catálogo público** (`/mas/catalogo-publico`, un enlace para que los clientes vean los productos **sin PIN**; separado del portal financiero) y **Estados de WhatsApp** (`/mas/estados-whatsapp`, imagen vertical 9:16). En otro modo muestran «Esta función es para tiendas de ropa y calzado». Ver `CATALOGO.md`.
- `fashion`: la ficha del producto abre en solo lectura con **Editar**, y tiene categoría y descripción corta; ver `VARIANTES.md`.
- B4.2: el **catálogo** de tallas (chips «39 - 4» editables, «Vista cliente» y la imagen para compartir). Ver `CATALOGO.md`.

## Transferencia (Bancolombia)

Nuevo método de pago `Transferencia`, aditivo (`ALTER TYPE "PayMethod" ADD VALUE 'Transferencia'`, migración `20261212140000_b3_transfer_method`). No cambia ninguna fila existente.

- Cuenta como **dinero recibido** (`recibido` y el nuevo `recibidoTransferencia` en estadísticas).
- **Nunca es caja.** El esperado de la caja cuenta solo Efectivo; Nequi sigue en su propio renglón (que tampoco entra al conteo de billetes), y Transferencia no está en ninguno de los dos.
- La forma `expected { efectivo, nequi, total }` **no cambia**: `total` sigue siendo `efectivo + nequi`, como siempre, para no alterar el historial ni la pantalla de caja de la dulcería. Una transferencia no mueve ninguno de los tres.
- Anular o devolver una venta por transferencia devuelve por transferencia: tampoco toca la caja.
- Los aportes y retiros de caja siguen aceptando solo Efectivo o Nequi.
- **Transferencia aparece como opción** donde el servidor la acepta: Cobrar, abonos (y corregir un pago, devolver saldo a favor), gastos y compras (surtir).
- En el resumen de caja, el renglón principal dice **«Efectivo esperado (solo efectivo)»** y debajo aparece, solo informativo, **«Transferencias recibidas»** (neto de los movimientos por transferencia del día). «Total» no cambia: sigue siendo efectivo + Nequi.
- VENTAS, DINERO RECIBIDO, GANANCIA, CAJA, FIADO y VALOR INVENTARIO siguen siendo métricas separadas.

## Inicio en el celular

En estado normal el encabezado de Inicio queda limpio: no muestra «Listo» ni «En el servidor». Solo si hace falta atención (sin conexión, algo pendiente que tarda, un envío rechazado, preparación incompleta) aparece una píldora discreta dentro del encabezado, que abre el detalle de pendientes; en las demás pantallas esa píldora flota sobre la barra solo en esos casos. El control manual (pendientes, último envío, reintentar, estado offline, actualizar preparación y protección del almacenamiento) vive en **Más → Datos → Sincronización y almacenamiento**.

El **Registro de ingresos** (`ledger`) trabaja con conexión: no prepara el dispositivo para usar sin internet ni pide protección del almacenamiento. En Dulcería y Ropa y calzado ambas cosas ocurren solas al iniciar sesión.

El encabezado verde de Inicio lleva unos arcos concéntricos muy suaves en la esquina superior derecha (solo ahí, solo decoración); el resto de la pantalla queda limpio.
