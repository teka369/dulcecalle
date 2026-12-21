# Colores del día (B6)

Cada día de negocio tiene un color fijo. Sirve para reconocer de un vistazo, en listas de ventas, apartados y movimientos, de qué día es cada cosa. **El color nunca va solo**: siempre acompaña la inicial del día (chip «Lu», «Ma»…) y el encabezado de grupo («Lun 14 dic»). Decisión de Jefecito tras la QA de #61: el chip va **solo en el encabezado de grupo** (ventas, apartados e Ingresos), no en cada fila; cada fila lleva la franja de 4 px. Los detalles (apartado, asiento) conservan su chip.

## Regla

```
color = PALETA[ díasDesdeÉpoca(fechaDeNegocio en la zona horaria del negocio) mod 7 ]
```

- Época en **jueves** (1970-01-01): índice 0 = jueves. El módulo es seguro antes de 1970 (`((n % 7) + 7) % 7`).
- La fecha de negocio se toma en la zona horaria del negocio (`business.timezone`; por defecto `America/Bogota`), no la del dispositivo. 23:59 y 00:00 caen en días distintos.
- Días consecutivos siempre difieren; la misma fecha da siempre el mismo color (determinista, sin tabla ni migración: se calcula).

## Paleta (DISENO §8.1)

| Índice | Día | Inicial | Color |
|---|---|---|---|
| 0 | Jueves | Ju | #B4572A |
| 1 | Viernes | Vi | #3F73C8 |
| 2 | Sábado | Sá | #3D8B4F |
| 3 | Domingo | Do | #C2467C |
| 4 | Lunes | Lu | #9E7D1F (ocre) |
| 5 | Martes | Ma | #1E8E8E |
| 6 | Miércoles | Mi | #7A5BC4 |

Contraste ≥ 3:1 contra los seis fondos (claro y oscuro) — verificado en `day-color.test.ts`. En CSS viven como `--day-0…--day-6` (`globals.css`); los componentes usan `var(--day-N)`, nunca hex.

## Una sola utilidad, front y back

- Front: `src/domain/day-color/day-color.ts`.
- Back: `backend/src/shared/day-color.ts` — **copia byte a byte** (el backend se despliega desde `backend/` y no puede importar fuera). Un test en cada suite (vitest y jest) falla si las dos copias difieren.
- Sincronía (falla el CI si divergen): `backend/src/shared/day-color.unit-spec.ts` corre en el job «Full backend suite» (`npm test`) y exige que las dos copias tengan el mismo sha256 y que ambas den exactamente las salidas del fixture compartido `src/domain/day-color/day-color.fixture.json` (fechas fijas, antes de 1970 y bordes de zona horaria). Vitest verifica lo mismo en el front.
- Exporta `dayColorIndex`, `dayColor`, `businessDateKey`, `daysSinceEpoch`, `dayChipLabel`, `dayGroupLabel`, `DAY_PALETTE`.

## Qué fecha usa cada cosa

- **Ventas** y **movimientos de caja/ledger**: su `businessDate` (`occurredOn`).
- **Apartados**: SIEMPRE `createdBusinessDate` (el día de creación). No cambia con abonos ni días posteriores y nunca se reescribe.

## UI

- Franja izquierda de 4 px **solo** en filas de venta (también en modo Candy, solo visual), tarjetas de apartado e ingresos de la libreta (B7). Nada más lleva franja.
- Chip de 2 letras (Lu Ma Mi Ju Vi Sá Do) con punto de 8 px; texto en `--ink` sobre `--surface-2`.
- Encabezados de grupo «Lun 14 dic» (con «Hoy · » el día actual del negocio).
- Leyenda «Colores del día»: Más → «Colores del día», y botón ⓘ en el primer encabezado de grupo de cada lista con franja (ventas y apartados; los apartados se agrupan por día de creación). 7 filas Lun–Dom, hoy marcado «Hoy» según la zona del negocio.
- Las gráficas NO usan la paleta diaria.
- `DayStripe`, `DayChip` y `Row dayDate` quedan listos para las filas de movimientos de B7.

## API / migración

B6 no agrega tablas ni campos para el color: el front lo calcula desde la fecha. Ojo: el PR #61 **sí trajo una migración**, `20261213180000_b5_layaway_cancel_hash` (columna nullable `layaways.cancel_payload_hash`, aditiva), pero es del arreglo BUG-60-2 (idempotencia de cancelar apartado), no del color. El apartado sigue devolviendo `createdBusinessDate` y `colorIndex` (calculado en el servidor con la misma utilidad).
