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
- **Ventas de antes de las tallas**: una venta siempre se puede corregir. Si una línea se vendió **antes** de que el producto tuviera variantes y el producto ya las tiene, al devolver o anular hay que elegir a qué talla o color vuelven las unidades: `variantId` por línea en la devolución (`lines[].variantId`) y por línea afectada en la anulación (`lines: [{ saleLineId, variantId }]`, también en la vista previa `dryRun`). El servidor valida que la variante sea de ese producto y negocio y no esté archivada (404 si no). La variante y el total del producto suben juntos y el movimiento de stock lleva el `variantId`; la línea de devolución guarda la variante elegida. Sin `variantId` responde 409 `LEGACY_LINE_HAS_VARIANTS`, y la app muestra el selector de talla y color por línea (antes de enviar si ya sabe que la línea es antigua, o al recibir el 409) y reenvía. El dinero (reembolso, caja, fiado, métricas) no cambia. En la anulación, los `lines` elegidos entran en el hash de idempotencia solo si vienen, así los hashes anteriores no cambian.
- Quitar (archivar) una variante solo con stock 0; su historial queda.
- Las preparaciones (combos de la dulcería) no aceptan productos con variantes.

## Idempotencia

El hash de la venta incluye `variantId` por línea **solo cuando viene**, así los hashes de ventas anteriores no cambian. Repetir la misma llave con otra variante → 422 `IDEMPOTENCY_MISMATCH`.

## Métricas

VENTAS, DINERO RECIBIDO, GANANCIA, CAJA, FIADO y VALOR INVENTARIO siguen separadas. El costo sigue siendo el promedio del producto (no por variante), así la ganancia y el valor del inventario se calculan igual que antes. En `fashion` no hay fiado (guarda del servidor de B3).

## Configuración (modesConfig)

`modesConfig.fashion`:

- `lowStockThreshold`: entero 0–999, por defecto **2 por variante**. Un producto está «Bajo» si alguna variante tiene stock ≤ umbral y > 0, y «Agotado» si todas están en 0.
- `sizePresets`: `{ categoría: [tallas] }`, por defecto Ropa XS S M L XL y Calzado 35–44 + Única.

El servidor valida estas dos llaves al guardar `PATCH /v1/business`.

## Pantallas (solo `fashion`)

- **Inventario** (`/inventario`): grilla visual (2 columnas en el celular, 3 en tableta, 5 en escritorio). Cada tarjeta muestra la foto 4:5 con la marca «⚠ Bajo» o «✕ Agotado», el nombre, el precio, los chips de talla con su stock («M·1»; en 0 van tachados), los puntos de color (con el nombre como texto alternativo) y el total. Búsqueda por nombre o SKU y filtros «Todos», «Stock bajo» y «Agotados», con «Limpiar filtros» cuando no hay resultados.
- **Ficha del producto**: sección «Tallas y colores» con la matriz tallas × colores y el stock de cada celda. «Agregar talla o color» ofrece las tallas del preset (Ropa / Calzado) o una talla escrita, un color y el stock inicial. Cada celda tiene un control **− / +** (zonas táctiles de 44 px): **+** abre **Surtir** con esa talla ya elegida y **−** es el **Ajuste** existente (me lo comí, regalo, perdido) con la talla y **pide confirmación** antes de descontar («¿Descontar 1 de Blusa (M · Azul)?»; «perdido» pide el motivo). No hay un tipo de movimiento nuevo. Si el producto tiene stock sin tallas, la ficha muestra **«Repartir el stock»**: filas de talla, color y cantidad, con la suma en vivo, y el botón solo se activa cuando da exactamente el stock. «Quitar» aparece en las celdas con 0 (solo el dueño).
- **Vender** (`/ventas/nueva`): venta rápida. Se busca el producto, se toca la foto, se elige la talla y el color (si hay una sola opción ya viene elegida), la cantidad (hasta lo disponible) y «Agregar». Luego «Cobrar», el medio (Efectivo, Nequi o Transferencia) y «Confirmar». Siempre es una venta pagada: no hay fiado. Los productos agotados no se pueden tocar. Si otro dispositivo vendió la última unidad, aparece el mensaje del servidor («… Quedó 0.») y el carrito sigue ahí para quitar esa línea.
- **Mi negocio** (`/mas/negocio`): «Inventario» con el umbral de stock bajo por talla.
- **Sin conexión**: una venta por variante se guarda como Pendiente, igual que las demás ventas, y descuenta el stock guardado de esa talla; el servidor vuelve a verificar al sincronizar. Agregar o quitar tallas, y surtir o dar de baja una talla, necesitan conexión.
