# Variantes (B4): talla y color con stock propio

Solo para negocios en modo `fashion`. Las dulcerías (`candy`) y sus productos sin variantes funcionan exactamente igual que antes.

## Modelo

- Tabla nueva `product_variants` (`size?`, `color?`, `sku?`, `stock`, `archived_at`). Cada variante tiene al menos talla o color.
- `variant_id` opcional en `sale_lines`, `sale_return_lines` y `stock_moves`. `NULL` = producto sin variantes (todo el historial existente).
- Migración `20261213150000_b4_product_variants`: solo agrega; no modifica ninguna fila existente.
- Una sola variante activa por combinación talla+color (sin distinguir mayúsculas).

## Regla del stock

Si un producto tiene variantes activas, **`products.stock` = suma del stock de sus variantes**. Toda operación de stock mueve la variante y el producto con el mismo delta, en la misma transacción, y el movimiento de stock guarda `variant_id`:

- **Venta**: cada línea indica `variantId`; si falta → 400 `VARIANT_REQUIRED`. Sin stock en la variante → 409 `INSUFFICIENT_STOCK` con «Camisa lino (M · Crudo) ya no tiene stock suficiente. Quedó 0.» y no se guarda nada de la venta (atómica).
- **Devolución y anulación**: devuelven las unidades a la misma variante de la línea vendida.
- **Surtir y baja**: con `variantId` (obligatorio si el producto tiene variantes).
- **Crear variante** con stock inicial: movimiento «inicial» sin caja, costo = costo promedio del producto (o `unitCost`).
- Un producto que ya tiene stock sin variantes no puede recibir variantes **una por una** (409 `VARIANTS_NEED_ZERO_STOCK`): las unidades no se reparten solas entre tallas.
- **Repartir el stock existente** (`POST /products/:id/variants/distribute`, `{ variants: [{ size?, color?, stock }] }`): crea las primeras variantes y reparte las unidades actuales. La suma tiene que ser **exactamente** el stock del producto (409 `STOCK_DISTRIBUTION_MISMATCH` si no). Todo en una transacción bajo el candado del negocio, sin dinero y sin cambiar el total del producto. Deja un ajuste de −stock sin talla y un ajuste de +cantidad por cada variante (con `variantId`), así el historial del producto sigue sumando su stock. Es idempotente: cada variante recibe un requestId derivado de la llave, así repetir la petición devuelve las mismas variantes y nunca reparte dos veces.
- **Ventas de antes de las tallas**: una venta siempre se puede corregir. Si una línea se vendió **antes** de que el producto tuviera variantes y el producto ya las tiene, al devolver o anular hay que elegir a qué talla o color vuelven las unidades: `variantId` por línea en la devolución (`lines[].variantId`) y por línea afectada en la anulación (`lines: [{ saleLineId, variantId }]`, también en la vista previa `dryRun`). El servidor valida que la variante sea de ese producto y negocio (404 si no). Si está archivada, se reactiva (ver abajo). La variante y el total del producto suben juntos y el movimiento de stock lleva el `variantId`; la línea de devolución guarda la variante elegida. Sin `variantId` responde 409 `LEGACY_LINE_HAS_VARIANTS`, y la app muestra el selector de talla y color por línea (antes de enviar si ya sabe que la línea es antigua, o al recibir el 409) y reenvía. El dinero (reembolso, caja, fiado, métricas) no cambia. En la anulación, los `lines` elegidos entran en el hash de idempotencia solo si vienen, así los hashes anteriores no cambian.
- Quitar (archivar) una variante solo con stock 0 (409 `VARIANT_HAS_STOCK` si no); su historial queda. Se puede archivar aunque tenga ventas que todavía se pueden devolver. El archivado corre en una transacción con candado de fila (`SELECT … FOR UPDATE`), y los movimientos de stock solo tocan variantes activas: si un Surtir llega al mismo tiempo, gana uno solo (o se archiva y el Surtir responde 404 sin mover nada, o entra el Surtir y el archivado responde 409).
- **Devolver o anular hacia una variante archivada** (QA #59, BUG-59-1): la variante se **reactiva** (`archived_at = null`) en la misma transacción que el movimiento de stock, así las unidades vuelven a estar a la venta y `products.stock` sigue siendo la suma de las variantes activas. Si mientras tanto se creó otra variante activa con la misma talla y color, las unidades van a esa (la archivada sigue archivada) y la línea de devolución y el movimiento guardan esa variante.
- Las preparaciones (combos de la dulcería) no aceptan productos con variantes. En `fashion` no hay combos ni «Preparar» (ver `MODOS.md`).

## Idempotencia

El hash de la venta incluye `variantId` por línea **solo cuando viene**, así los hashes de ventas anteriores no cambian. Repetir la misma llave con otra variante → 422 `IDEMPOTENCY_MISMATCH`.

Crear una variante (`POST /products/:id/variants`) guarda el hash del cuerpo (`payload_hash`, migración `20261213153000_b4_variant_payload_hash`): misma llave y mismo cuerpo devuelve la misma variante; misma llave con otro cuerpo (talla, color, SKU, stock o costo) → 422 `IDEMPOTENCY_MISMATCH`, nunca otra variante en silencio. Las variantes creadas antes no tienen hash y se reconocen solo por la llave.

Repartir stock (`POST /products/:id/variants/distribute`, OBS-59-3) guarda en cada variante creada la llave del cliente (`distribute_key`, migración aditiva `20261213170000_b5_variant_distribute_key`) y el hash del cuerpo (`payload_hash`): misma llave y mismo cuerpo devuelve las mismas variantes; misma llave con otro cuerpo u otro producto → 422 `IDEMPOTENCY_MISMATCH`. Los repartos anteriores (sin llave guardada) se siguen reconociendo por los ids derivados de la llave y el cuerpo.

## Métricas

VENTAS, DINERO RECIBIDO, GANANCIA, CAJA, FIADO y VALOR INVENTARIO siguen separadas. El costo sigue siendo el promedio del producto (no por variante), así la ganancia y el valor del inventario se calculan igual que antes. En `fashion` no hay fiado (guarda del servidor de B3).

## Configuración (modesConfig)

`modesConfig.fashion`:

- `lowStockThreshold`: entero 0–999, por defecto **2 por variante**. Un producto está «Bajo» si alguna variante tiene stock ≤ umbral y > 0, y «Agotado» si todas están en 0.
  - Inicio de moda («Atención en inventario» y el contador de poco stock) usa este umbral por variante, no el 5 de dulces (BUG-59-2). Dulces no cambia.
  - Un producto nuevo de moda sin `lowStockAt` toma este umbral como valor por defecto; en dulces sigue siendo 5.
- `sizePresets`: `{ categoría: [tallas] }`, por defecto Ropa XS S M L XL y Calzado 35–44 + Única.

El servidor valida estas dos llaves al guardar `PATCH /v1/business`.

## Datos del producto (solo `fashion`)

La ficha del producto (`/inventario/<id>`) abre en **solo lectura**: la tarjeta «Datos del producto» lleva la insignia «Solo lectura» y el botón **Editar** (el encabezado ya no tiene el botón de edición de dulcería). Al editar pasa a «Editando» y ofrece **Guardar cambios** / **Cancelar**; al guardar muestra «✓ Cambios guardados». Un producto archivado no se puede editar.

- **Nombre**, **precio**, **umbral de stock bajo** y si el producto se vende, como en el resto de la app. El stock y el costo promedio **no se editan aquí**: cambian solo con movimientos (Surtir y Ajustes). Tallas, fotos e historial se editan abajo, sin pulsar «Editar».
- **Categoría**: texto libre de hasta **60 caracteres**; vacío = «General». Es la que usan el filtro por categoría de la «Vista cliente» y del catálogo público. Se puede poner también al crear el producto («Categoría (opcional)» en Inventario → Agregar producto, `/inventario/nuevo`).
- **Descripción corta (opcional)**: hasta **240 caracteres** (campo `description`, `null` si queda vacía). Se ve en el detalle del **catálogo público**. Se puede poner al crear el producto («Descripción corta (opcional)») o desde «Editar».
- Categoría y descripción las acepta el servidor en `POST`/`PATCH /v1/products` (ver `API_CONTRACT.md`); la app las muestra solo en `fashion`.

## Colores y miniatura

- Al escribir un color, un punto de color muestra una **vista previa local** (sin red). La app lleva un diccionario propio de **42 colores** en español (negro, blanco, hueso, crema, beige, arena, camel, café, chocolate, tabaco, kaki, gris, plata, grafito, azul, azul marino, azul rey, celeste, turquesa, jean, rojo, vino, fucsia, rosado, palo de rosa, coral, naranja, terracota, cobre, mostaza, amarillo, dorado, verde, verde oliva, verde militar, verde limón, menta, esmeralda, morado, lila, lavanda y crudo). Los códigos están en `src/domain/inventory/colors.ts`.
- Reconoce sin importar mayúsculas ni tildes, plurales y género (`rojos`, `roja`), sinónimos (`marrón` → café, `rosa` → rosado, `denim` → jean, `burdeos` → vino…), los modificadores «claro» y «oscuro», las mezclas de dos colores («negro/blanco», «azul y rojo») y los especiales «multicolor», «estampado», «combinado» y «animal print».
- Un color que no reconoce **se guarda tal como se escribió**: el punto sale con borde punteado y el aviso «No reconocemos este color; se guardará tal como lo escribes.». La vista previa nunca cambia ni rechaza lo que la persona escribe.
- El formulario **«+ Agregar talla o color»** muestra la **miniatura del producto** y «Agregando a <producto>», colores sugeridos (Negro, Blanco, Hueso, Azul, Rojo, Café), una vista previa del resultado («Quedará como 40 - 2 · Negro») y avisa si ya existe esa talla y color.
- Los puntos de color se usan también en la tarjeta de inventario, la venta rápida, el panel de tallas y colores y el detalle del catálogo público.

## Pantallas (solo `fashion`)

- **Inventario** (`/inventario`): grilla visual (2 columnas en el celular, 3 en tableta, 5 en escritorio). Cada tarjeta muestra la foto 4:5 con la marca «⚠ Bajo» o «✕ Agotado», el nombre, el precio, los chips de talla con su stock («M - 1»; en 0 van tachados; ver `CATALOGO.md` para la edición en línea y la «Vista cliente»), los puntos de color (con el nombre como texto alternativo) y el total. Búsqueda por nombre o SKU y filtros «Todos», «Stock bajo» y «Agotados», con «Limpiar filtros» cuando no hay resultados.
- **Ficha del producto**: sección «Tallas y colores» con la matriz tallas × colores y el stock de cada celda. «Agregar talla o color» ofrece las tallas del preset (Ropa / Calzado) o una talla escrita, un color y el stock inicial. Cada celda tiene un control **− / +** (zonas táctiles de 44 px): **+** abre **Surtir** con esa talla ya elegida y **−** es el **Ajuste** existente (Ajuste, Regalo, Perdido / dañado; «Ajuste» y «Perdido» piden un motivo escrito) con la talla y **pide confirmación** antes de descontar («¿Descontar 1 de Blusa (M · Azul)?»; «perdido» pide el motivo). No hay un tipo de movimiento nuevo. Si el producto tiene stock sin tallas, la ficha muestra **«Repartir el stock»**: filas de talla, color y cantidad, con la suma en vivo, y el botón solo se activa cuando da exactamente el stock. «Quitar» aparece en las celdas con 0 (solo el dueño).
- **Vender** (`/ventas/nueva`): venta rápida. Se busca el producto, se toca la foto, se elige la talla y el color (si hay una sola opción ya viene elegida), la cantidad (hasta lo disponible) y «Agregar». Luego «Cobrar», el medio (Efectivo, Nequi o Transferencia) y «Confirmar». Siempre es una venta pagada: no hay fiado. Los productos agotados no se pueden tocar. Si otro dispositivo vendió la última unidad, aparece el mensaje del servidor («… Quedó 0.») y el carrito sigue ahí para quitar esa línea.
- **Mi negocio** (`/mas/negocio`): «Inventario» con el umbral de stock bajo por talla.
- **Sin conexión**: una venta por variante se guarda como Pendiente, igual que las demás ventas, y descuenta el stock guardado de esa talla; el servidor vuelve a verificar al sincronizar. Agregar o quitar tallas, y surtir o dar de baja una talla, necesitan conexión.
