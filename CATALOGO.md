# Catálogo de Ropa y Calzado (B4.2, solo `fashion`)

Una sola información, dos formas de verla. **No hay tablas ni migraciones nuevas**: todo sale de `ProductVariant.size` y `ProductVariant.stock` (más `reserved`, que el servidor calcula con los apartados activos).

## La regla de Juan: «40 - 2» no es un rango

«40 - 2» significa **talla 40, 2 pares**. La talla (texto) y la cantidad (número) son campos separados; el guion es solo presentación. Nada en el código interpreta guiones ni rangos: una talla escrita «39-4» sigue siendo una talla con su propio stock.

## Vista admin (dueño y personal)

- Cada tarjeta de `/inventario` muestra chips **«39 - 4»** con el stock **físico** por talla. Los colores de una misma talla se suman.
- Si hay unidades en apartados: **«40 - 2 (1 apartado)»** (plural «2 apartados»). Si todo está apartado: «· sin disponible».
- Stock bajo (disponible ≤ umbral y > 0): «⚠ 41 - 2». En 0: tachado y con borde punteado. El estado nunca depende solo del color.
- **Edición en línea**: tocar un chip abre un editor debajo de los chips (sin cambiar de pantalla) con **− [n] +**. Cada chip tiene zona táctil de 44 px (el chip se ve de 32 px).
  - **+** y «Surtir»: abre el **Surtir** existente con la talla y la cantidad ya elegidas.
  - **−** y «Guardar»: es el **Ajuste** existente (Ajuste, Regalo, Perdido / dañado; en `fashion` no existe «Me lo comí») y **pide confirmación** («¿Descontar 1 de Tenis Runner (40)?»). Nunca baja de lo apartado: se detiene y avisa «Hay 1 apartado en esta talla».
  - Si la talla tiene varios colores, primero se elige el color.
  - Sin conexión el editor queda deshabilitado («Necesitas conexión para cambiar el stock»). Esc o «Cancelar» cierra y devuelve el foco al chip.
- La matriz talla × color de la ficha del producto sigue siendo la edición completa.

## Vista cliente

- Interruptor **«Vista cliente»** (44 px) en la cabecera del inventario. Se recuerda **por dispositivo y por negocio**. Necesita conexión (las reservas vienen del servidor): sin conexión queda deshabilitado con «La vista cliente necesita conexión» y se muestra la vista admin.
- Tarjetas con la **foto como protagonista** (4:5), degradado oscuro abajo y, encima, nombre (2 líneas), precio y chips cortos **«39 · 4 pares»** (hasta 4; el resto como «+N»). Sin foto: iniciales del producto.
- **DISPONIBLE = físico − apartado.** Se muestra solo lo disponible; nunca costo, stock físico, apartados ni SKU.
- «par/pares» si el producto es de **Calzado**; «unidad/unidades» en Ropa. Singular: «1 par», «1 unidad».
- Las tallas en 0 se **ocultan**; en el detalle, «Ver tallas agotadas» las muestra como «Talla 42 · Agotada». Si todo está en 0: «Agotado» (velo oscuro y etiqueta). «⚠ Últimas» si alguna talla tiene disponible ≤ umbral.
- Filtros: búsqueda (la del encabezado), categoría y talla (solo tallas con disponible).
- **Detalle**: hoja inferior en el celular y panel lateral de 480 px en pantallas grandes. Foto 4:5 (hasta 3 fotos), nombre completo, precio, «Talla 39 · 4 pares disponibles» y **Compartir**.

## Compartir (imagen para WhatsApp)

- La imagen se genera **en el dispositivo** (Canvas 2D): **1080×1350 JPEG**, calidad 0,85; si pasa de **1 MB** baja a 0,75 y luego a 864×1080.
- Contenido: foto (o iniciales), logo y nombre del negocio, nombre, precio, hasta 6 tallas («Talla 39 · 4 pares»; con más, 5 y «+N tallas más») y **«Disponibilidad al dd/mm/aaaa»** con la fecha del negocio en su zona horaria. **Nunca** costo, stock físico, apartados, SKU ni clientes.
- Se entrega con la **Web Share API** (archivo `catalogo-<producto>.jpg`). Si el navegador no comparte archivos, se **descarga** y se avisa «Imagen descargada. Adjúntala en WhatsApp.». Cancelar el menú de compartir no muestra error.
- Se puede compartir desde el detalle y desde el botón ↗ de cada tarjeta. Necesita conexión (la disponibilidad debe estar fresca). Si la foto no carga, la imagen sale con iniciales y se avisa.
- Producto agotado: se puede compartir y la imagen dice «Agotado».

## Devolver con pagos mixtos (ajuste pendiente de B7)

Antes de confirmar una devolución de una venta que vino de un apartado con pagos mixtos, la pantalla muestra **«Reembolso por método»** con el reparto real, por ejemplo «$ 45.000 Nequi + $ 5.000 Efectivo». Lo calcula el servidor con la misma función que usa la devolución (`GET /v1/sales/:id/refund-preview?amount=N`, solo lectura): nunca supera lo que aún le queda a cada método. Ver `APARTADOS.md`.

## Catálogo público (sin PIN, solo `fashion`)

Un enlace que el dueño comparte para que cualquiera vea los productos sin entrar a nada: **sin PIN, sin cuenta y sin código de cliente**. No tiene relación con el **portal financiero de clientes** (`/cliente`, con código y PIN), que sigue igual y es el único que muestra deudas, compras y comprobantes.

**Dónde está:** Más → Compartir → **Catálogo público** (`/mas/catalogo-publico`). Solo en modo `fashion`; en otro modo se ve el aviso «Esta función es para tiendas de ropa y calzado».

**Pantalla del negocio**

- **Activar catálogo público** (solo el **dueño**; el personal ve «Solo el dueño del negocio puede activar este enlace.»). Muestra el enlace `<dominio de la app>/catalogo/<token>` (en producción, `https://ventikaa.vercel.app/catalogo/<token>`) con **Copiar enlace**, **Compartir** (si el navegador lo permite) y **Ver como cliente**.
- **Renovar enlace** (dueño, con confirmación): crea un token nuevo y el anterior **deja de funcionar de inmediato** (responde «Este enlace no es válido o ya fue reemplazado.»).
- **Desactivar catálogo** (dueño, con confirmación): el enlace deja de mostrar productos. Si se vuelve a activar, **es el mismo enlace** (el token se conserva).
- Activar, renovar y desactivar necesitan conexión.
- El panel lo dice así: lo que ven los clientes es foto, nombre y precio, y tallas, colores y pares disponibles; **no** ven costos, stock real y apartados, ni tus clientes y ventas.

**Lo que ve el cliente** (`/catalogo/<token>`, página sin barra de la app y sin iniciar sesión)

- Nombre y logo del negocio (el de ESE negocio; la página no muestra marca de VENTIKA), búsqueda por nombre, filtro por categoría y por talla, y «Disponibilidad al dd/mm/aaaa» con la fecha en la zona horaria del negocio.
- Por producto: fotos, nombre, categoría, **descripción corta** (si la hay), precio, y las tallas y colores con unidades disponibles (con punto de color). «Agotado» o «Últimas» según el umbral del negocio.
- **Disponible = stock − apartado.** Se ve cuántas unidades se pueden vender, nunca el stock físico, el costo, los apartados, el SKU ni datos de clientes o ventas.
- Entran solo los productos activos, vendibles y de tipo estándar (no archivados, no insumos, no combos).
- Mensajes: enlace desconocido o reemplazado → «Este enlace no es válido o ya fue reemplazado.» (404); catálogo desactivado → «Este catálogo no está disponible por ahora.» (410); sin productos → «Esta tienda aún no tiene productos disponibles.»; sin red → «No pudimos cargar el catálogo.» con «Reintentar».
- La página no se indexa (`robots: noindex`, cabecera `X-Robots-Tag: noindex`) y la lectura no envía credenciales, `Authorization` ni `X-Business-Id`.

**API** (detalle en `API_CONTRACT.md`, «Public catalog»): `GET /v1/business/public-catalog`, `POST /v1/business/public-catalog/enable|rotate|disable` y la lectura pública `GET /v1/public/catalog/:token`. Columnas nuevas en `businesses`: `public_catalog_enabled` y `public_catalog_token` (migración `20261221120000_fashion_public_catalog_and_description`).

## Estados de WhatsApp (imagen vertical 9:16, solo `fashion`)

Genera una imagen lista para usar como **Estado de WhatsApp**. VENTIKA **no publica nada en WhatsApp**: la persona guarda o comparte la imagen y la sube ella misma desde WhatsApp → Estados.

**Dónde está:** Más → Compartir → **Estados de WhatsApp** (`/mas/estados-whatsapp`), solo en `fashion`. Necesita conexión (la disponibilidad tiene que estar fresca): sin ella se pide conexión para leer la disponibilidad actual.

**Flujo**

1. Lista de productos activos, vendibles y que no son combos, con búsqueda y el filtro **Con stock** (activo por defecto; el otro filtro muestra todos).
2. Vista previa de la tarjeta del producto elegido, con **‹ Anterior** y **Siguiente ›** para recorrer la lista.
3. **Compartir imagen** (Web Share con el archivo, si el navegador lo permite) o **Descargar imagen (9:16)**. Si se descarga: «Imagen guardada. Ábrela en WhatsApp → Estados.». Cancelar el menú de compartir no muestra error.
4. Los productos agotados no se pueden exportar (los botones quedan deshabilitados).

**La imagen**

- **1080 × 1920 px**, JPEG, generada **en el dispositivo** (Canvas 2D). No sube nada a Cloudinary. Calidad 0,88; si pesa más de 1,5 MB baja a 0,8 y luego reduce la escala al 80 %.
- Archivo `estado-<producto>.jpg`.
- Contenido: foto del producto (o iniciales), logo y nombre del negocio, nombre, precio, tallas («39 · 4 pares») con sus colores y la disponibilidad. **Nunca** costo, stock físico, apartados, SKU ni clientes, y **sin marca de VENTIKA**: solo la del negocio.
- Si la foto no carga: «No se pudo cargar la foto; la imagen sale sin ella.»
- Es un generador independiente del de **Compartir** de la sección anterior (4:5, 1080×1350): no lo reemplaza.

## Diferencias con el diseño (por el código real)

- **Escritorio**: la app tiene una sola columna de 512 px centrada (sin barra lateral de 240 px). La vista cliente usa 2 columnas dentro de esa columna, en 390 y en 1440; el detalle sí es panel lateral de 480 px en pantallas anchas. Un diseño de escritorio con 3–4 columnas queda para un cambio aparte del shell.
- **Panel de la tarjeta**: a 173 px de ancho no caben nombre, precio y dos filas de chips en el 38 % inferior; el panel crece según su contenido, el degradado empieza más arriba para que el texto siga en ≥ 0,65 de negro, y la tarjeta muestra hasta 4 chips (no 6).
- **Compartir en la tarjeta**: en vez de un menú «⋯», un botón ↗ de 44 px (misma acción que el del detalle).
- **Surtir** sigue siendo la pantalla existente (el editor en línea navega con la talla y la cantidad ya elegidas), no una hoja inferior.
- El chip de la **venta rápida** («M·1») no cambia, como pide el diseño.

## Pruebas

- Vitest: `src/domain/inventory/catalog.test.ts` (los 10 escenarios de Juan, filtros, imagen sin datos internos), `src/data/media/share.test.ts`, `src/data/media/share-image.test.ts`.
- Playwright: `e2e/b42-catalog.spec.ts` (390 y 1440) y `e2e/b42-devolver-split.spec.ts`.
- Backend: `test/b5-layaways.e2e-spec.ts` (vista previa del reparto igual a la devolución real, validaciones y aislamiento) y `test/fashion-beta-close.e2e-spec.ts` (catálogo público, preparaciones solo en `candy`, motivos de baja).
- Playwright: `e2e/beta-fashion-close.spec.ts` (cierre del beta de `fashion`).
