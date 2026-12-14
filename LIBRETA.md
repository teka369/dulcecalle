# B7 — Modo libreta (registro de ingresos)

Solo para negocios en modo **ledger** («Registro de ingresos»). Dulces y ropa no ven Ingresos ni Impuestos (aviso honesto `mode-unavailable`, y el backend responde 400 `INGRESOS_NOT_AVAILABLE_FOR_MODE`).

## Qué hay

- **Ingresos** (pestaña): lista de asientos con filtros (fechas, categoría, medio), total del filtro (bruto / impuesto / neto) y **Exportar CSV**.
- **Estadísticas** (pestaña): Hoy / Semana / Mes / Año con comparación contra el período anterior y gráficas (por día, acumulado del mes vs. mes anterior, por categoría, por medio, impuestos, por mes). Cada gráfica tiene «Ver tabla».
- **Inicio**: tarjetas «Hoy» y «Este mes» (neto, bruto, impuesto); no se muestra el bloque de ventas.
- **Más → Impuestos** (solo el dueño edita): tarifas con nombre, porcentaje y modo (incluido / adicional).

## Reglas de dinero

- Un asiento guarda **bruto, impuesto y neto** en pesos enteros y una **foto** de cada impuesto aplicado (nombre, tarifa, modo, valor). Cambiar o desactivar una tarifa no cambia asientos viejos.
- **Incluido**: el monto escrito es el total; neto = redondeo half-up de monto × 10000 / (10000 + suma de tarifas incluidas). **Adicional**: el monto escrito es el neto; el impuesto se suma encima. Se redondea **una vez por asiento** y el total se reparte entre impuestos por mayor residuo. La misma matemática vive en `src/domain/income/tax-math.ts` y `backend/src/shared/tax-math.ts` (copias idénticas, test de sincronía con fixture compartido).
- Los asientos **no se editan ni se borran**: «Reversar» crea un asiento espejo en negativo **con la fecha del día en que se reversa** (los días pasados nunca cambian), con `reversalOfId` al original; los dos asientos muestran el vínculo («Reverso de DC-IN-0002» / «Reversado por DC-IN-0003»). En los reportes por período cada uno cuenta en su propia fecha: el original sigue en su día y el reverso resta en el día del reverso. «Corregir» = reverso + asiento nuevo, en una sola operación; el nuevo también queda hoy por defecto (se puede elegir otra fecha, como en cualquier asiento). Solo el dueño reversa o corrige; el personal registra.
- Numeración `{docPrefix}-IN-0001` por negocio, igual que los apartados: `DC-IN-0001` en negocios existentes, `SG-IN-0001` en los nuevos.
- «Asientos» (conteo) = asientos registrados; un reverso no es un asiento.
- Idempotencia: `Idempotency-Key` (o `requestId`); la misma llave con otros datos → 422 `IDEMPOTENCY_MISMATCH`. Reversar dos veces → 409 `INCOME_ALREADY_REVERSED`.
- La libreta es **solo en línea**: sin conexión se muestra el aviso y no se encola nada (una repetición offline recibe 409 `INCOME_ONLINE_ONLY`).
- Los ingresos de la libreta no son VENTAS, ni CAJA, ni FIADO, ni VALOR INVENTARIO: no tocan esas cifras.

## CSV

Separador `;` y BOM UTF-8 (abre bien en Excel en español), columnas en español, celdas protegidas contra fórmulas (`=`, `+`, `-`, `@` llevan un apóstrofo delante).

## Decisiones de Jefecito

- CSV con `;` y BOM.
- El dueño reversa y corrige; el personal registra.
- Solo en línea.
- Reparto de impuestos por mayor residuo.
- Las tarifas no se editan (se desactiva y se crea otra).
- «Semana» = últimos 7 días; Mes y Año = lo que va corrido.
- El reverso va en la fecha del día en que se hace (no en la del original).
- Número `{docPrefix}-IN-0001`.
