# VENTIKA — Brand starter kit

**Descriptor:** Plataforma de gestión adaptable para negocios  
**Tagline:** Tu negocio, claro.

## Idea de marca
VENTIKA es el nombre de la plataforma que ayuda a negocios distintos a organizar su operación con claridad. No representa una tienda específica: cada negocio conserva su propio nombre y logo dentro de la aplicación.

El isotipo geométrico reúne planos que forman una V abierta. Representa procesos que se conectan y avanzan, sin recurrir a símbolos de IA, cerebros, destellos ni clichés tecnológicos.

## Paleta

| Token | Hex | Uso |
|---|---|---|
| Verde petróleo | `#173F3A` | Marca principal, títulos y elementos de confianza |
| Terracota | `#C77A55` | Acentos, puntos de acción y detalles |
| Marfil | `#F4F1EA` | Fondos cálidos y superficies secundarias |
| Verde profundo | `#315B55` | Texto secundario y estados sobrios |

## Tipografía sugerida
Inter o Manrope para interfaz y comunicación. Preferir pesos 400–700, jerarquías claras y buen espacio entre elementos. No usar tipografías futuristas o excesivamente geométricas.

## Uso
- El logo principal se usa en login, registro, landing, página de ayuda y material de la plataforma.
- El isotipo se usa en favicon, icono PWA y espacios compactos.
- Después de seleccionar/autenticar un negocio, sus espacios de trabajo muestran el nombre y logo de ESE negocio. No sustituir esa marca por VENTIKA.
- Mantener VENTIKA como marca del producto y la marca comercial del negocio como identidad del tenant.
- Sobre fondos claros usar los SVG/PNG entregados. Para fondos oscuros crear una variante oficial invertida desde el vector, sin filtros CSS improvisados.

## Archivos
- `ventika-logo.svg`: lockup vectorial principal con tagline.
- `ventika-logo.png`: exportación PNG transparente de alta resolución.
- `ventika-isotipo.svg`: isotipo cuadrado vectorial.
- `ventika-isotipo.png`: exportación PNG cuadrada.
- `ventika-logo-concept.png`: exploración gráfica de referencia; el SVG limpio es la fuente preferida para integrar el producto.

## Nota de disponibilidad
VENTIKA es una propuesta de nombre, no una marca registrada ni una disponibilidad jurídica confirmada. Antes de invertir en registro, dominios o publicidad, realizar búsqueda de antecedentes fonéticos y nominativos en SIPI/SIC para Colombia y en los mercados de operación previstos.

## Implementación en el producto

- **Recursos** en `public/brand/`: `ventika-logo.svg/png`, `ventika-isotipo.svg/png` las variantes para fondo oscuro `ventika-logo-dark.svg`, `ventika-isotipo-dark.svg` y los lockups compactos (sin lema) `ventika-logo-compact.svg` y `ventika-logo-compact-dark.svg` (colores reales en el vector, sin filtros CSS; el wordmark va en contornos, sin `<text>`). Para correos se usa `ventika-logo-email.png` (los clientes de correo no pintan SVG). Los logos se regeneran con `python3 scripts/brand/generate-logos.py`. El componente `PlatformLogo` elige lockup completo (≥ 768 px) o compacto y la variante clara/oscura; solo se usa en pantallas sin sesión. El favicon es `public/favicon.svg` y `public/favicon.ico`.
- **Iconos PWA** (`public/icons/`: 192, 512, 512 maskable, apple-touch 180, favicon 16/32) se regeneran con `python3 scripts/brand/generate-icons.py` a partir de la geometría del isotipo.
- **Paleta**: la paleta por defecto (id técnico `neutral`, etiqueta «VENTIKA») usa `#173F3A`, `#C77A55`, `#F4F1EA` y `#315B55` en `src/app/globals.css`; el modo oscuro usa un verde petróleo muy oscuro. Las demás paletas siguen disponibles. Tipografía: Inter (interfaz) y Manrope (marca), ya autoalojadas.
- **Dónde aparece VENTIKA**: login, registro, login de clientes, acceso de tienda, manifiesto, título y metadatos, correos y la tarjeta compartida cuando no hay negocio. Con una sesión activa, cada pantalla muestra el nombre y logo del negocio (`business.name`, `business.logoUrl`).
- **No cambia** (identificadores técnicos): repositorio, `dulcecalle` en rutas, variables, claves de almacenamiento, bases IndexedDB, carpetas de Cloudinary, migraciones y el prefijo de documentos `DC`/`SG`.
