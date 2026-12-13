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
- Un producto que ya tiene stock sin variantes no puede recibir variantes (409 `VARIANTS_NEED_ZERO_STOCK`): las unidades no se reparten solas entre tallas.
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
