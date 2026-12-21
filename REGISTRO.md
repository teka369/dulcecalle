# Registro de negocios en VENTIKA

VENTIKA es la plataforma; cada negocio que se registra conserva su propio nombre y logo dentro de la app. El nombre del negocio es el «nombre de la tienda» del formulario.

## Modo de registro

**Por defecto el registro es normal y directo.** Correo + contraseña (y los datos de la tienda): `POST /auth/register` crea el usuario, el negocio **activo** (tipo, zona horaria, teléfono y `docPrefix = 'SG'`) y la membresía `owner` en una sola transacción, y responde con la sesión (`accessToken` y `refreshToken`, los mismos que da el login). La persona queda dentro de la app. No hay verificación de correo, ni aprobación de un administrador, ni captcha obligatorio. No hace falta SMTP ni Turnstile.

```json
{ "ok": true, "status": "ACTIVE", "user": { "id": "…", "email": "…" },
  "business": { "id": "…", "name": "…", "mode": "ledger", "timezone": "America/Bogota" },
  "accessToken": "…", "refreshToken": "…" }
```

- Un correo que ya tiene cuenta responde 409 `CONFLICT` («Ese correo ya tiene una cuenta. Entra con tu contraseña.»). En un registro normal el formulario tiene que poder decirlo.
- Siguen igual: el límite de intentos (8 cada 15 min por IP), el hash de contraseña (bcrypt), el honeypot y la validación del formulario.
- Si quedó una solicitud abierta del flujo anterior con ese mismo correo, se marca `EXPIRED` y queda anotado en su historial (`superseded_by_direct_signup`).
- En este modo nada del registro ni del login responde `503 MAIL_NOT_CONFIGURED`. `POST /auth/register/resend` responde `{ ok: true }` sin enviar nada, y `POST /auth/register/verify` responde 400 («Este enlace ya no sirve»).
- El frontend, al recibir `status: "ACTIVE"`, guarda la sesión y entra directo a Inicio. No muestra «Revisa tu correo» ni «pendiente de aprobación».

### Registro con verificación y aprobación (opcional)

El flujo anterior (verificar correo → un administrador aprueba) solo se activa cuando **las dos** cosas se cumplen:

1. `REGISTRATION_REQUIRE_APPROVAL=true` (exactamente `true`, sin importar mayúsculas ni espacios; cualquier otro valor lo deja apagado), **y**
2. el correo está configurado (`MAIL_HOST` y `MAIL_FROM`).

Con la bandera en `true` pero sin correo, el registro sigue siendo directo: nunca falla con 503. Lo que sigue de este documento describe ese flujo opcional.

---

El flujo con aprobación no crea una cuenta al enviar el formulario. Crea una solicitud. La persona entra solo cuando confirma su correo **y** un administrador de la plataforma la aprueba.

Las cuentas que ya existían no pasan por este flujo. Su correo, su contraseña, su rol y su negocio no cambian. El método interno `IdentityService.register` sigue creando un dueño directo para las pruebas y la semilla; no está publicado en HTTP y ahora exige el nombre del negocio (ya no hay nombre por defecto).

## Qué pide el formulario

| Campo | Regla |
|---|---|
| Nombre de la persona | 2 a 80 caracteres |
| Correo | Correo válido. Es el usuario de entrada |
| Contraseña y confirmación | 8 a 72 caracteres. La confirmación no se guarda |
| Nombre de la tienda | 2 a 80 caracteres. Es el nombre del negocio al aprobar |
| Tipo de negocio | `candy` (Dulcería), `fashion` (Ropa y calzado) o `ledger` (Registro de ingresos) |
| Zona horaria | Opcional. Por defecto `America/Bogota`. Tiene que ser una zona IANA real; se guarda con la escritura canónica (`america/bogota` → `America/Bogota`) o responde 400 |
| Teléfono | Opcional. Mismo formato que en «Mi negocio» |

**La zona horaria solo se elige aquí.** Después de aprobada, `PATCH /v1/business` la rechaza con `TIMEZONE_READ_ONLY` y «Mi negocio» la muestra de solo lectura.

**El logo no se pide en el registro.** Se sube después, desde Más › Mi negocio (en el registro directo, apenas se crea la cuenta; con aprobación, después de aprobada), con el flujo de logo que ya existe (Cloudinary firmado; sin Cloudinary responde 503 `MEDIA_NOT_CONFIGURED`). Motivo: antes de aprobar no hay negocio ni carpeta, y una subida anónima sería una puerta de abuso.

## Estados

| Estado | Qué significa | ¿Puede entrar? |
|---|---|---|
| `PENDING_EMAIL_VERIFICATION` | Falta abrir el enlace | No |
| `PENDING_ADMIN_APPROVAL` | Correo confirmado, falta un administrador | No |
| `APPROVED` | Ya existe usuario + negocio configurado + membresía `owner` | Sí |
| `REJECTED` | Un administrador dijo que no | No. El formulario no la reactiva |
| `EXPIRED` | El enlace o el plazo de 7 días venció | No, hasta que vuelva a registrarse |

Un correo sin confirmar no llega al administrador. Abrir el enlace no aprueba la cuenta. Aprobar y rechazar son `POST` con sesión de administrador. No hay enlace mágico de aprobación.

Mientras la solicitud sigue viva, un segundo formulario no cambia nada (ni nombre, ni contraseña, ni tienda, ni enlace). La respuesta es la misma de siempre, para no decir si el correo existe. Una solicitud `EXPIRED` o con el plazo vencido sí se reemplaza con el siguiente formulario.

## Aprobación

Aprobar ocurre en **una sola transacción**:

1. Se reclama la solicitud (`PENDING_ADMIN_APPROVAL` → `APPROVED`) y se anula el hash del enlace.
2. Se crea el usuario con el hash de contraseña ya guardado.
3. Se crea el negocio con el nombre de la tienda, el tipo, la zona horaria, el teléfono, `docPrefix = 'SG'`, `modesConfig = {}` y `configuredAt`. No existe un negocio sin configuración.
4. Se crea la membresía `owner`.
5. Se registra la decisión y se encola el correo de aprobada.

Si algo falla (por ejemplo, el correo ya es una cuenta), se deshace todo: no queda usuario, ni negocio, ni membresía, y la solicitud sigue pendiente. Repetir la aprobación es idempotente: devuelve el mismo `userId` y `businessId` con `idempotent: true`.

Quién aprueba no es un rol de la tienda. Es un correo de `PLATFORM_ADMIN_EMAILS` (configuración del servidor), comprobado contra el usuario real de la base. El menú de Más solo esconde el enlace; no es la autorización.

## Numeración de documentos

Los negocios nuevos numeran con el prefijo `SG` (`SG-000001`, `SG-P-000001`, `SG-R-000001`…). Los negocios que ya existían conservan `DC` y su historial no cambia.

Cada venta y cada abono guardan el prefijo con el que nacieron (`doc_prefix`). Si luego el dueño cambia el prefijo, solo los documentos nuevos lo usan. Las filas anteriores a este cambio no tienen prefijo guardado y se leen como `DC`. Recibos, reversos, devoluciones e imputaciones ya guardaban el número completo y no se tocan. Los códigos de cliente siguen la misma regla: un cliente nuevo toma el prefijo del negocio al crearse (`SG-0001` en un negocio nuevo, `DC-0001` en uno existente) y la numeración sigue sin reutilizar números. Un código ya asignado nunca se reescribe. El portal acepta el código con cualquier prefijo (`sg 1`, `SG-0001`, `dc0001`).

## Correo

Los correos no llevan marca de ningún negocio: colores de la marca VENTIKA (verde petróleo, terracota y marfil) y el nombre de la plataforma, **VENTIKA** (constante `MAIL_PRODUCT_NAME` en `backend/src/identity/email-templates.ts`).

| Variable | Uso |
|---|---|
| `MAIL_HOST` `MAIL_PORT` `MAIL_USER` `MAIL_PASSWORD` `MAIL_FROM` `MAIL_SECURE` | SMTP que envía (nodemailer) |
| `REGISTRATION_REQUIRE_APPROVAL` | Por defecto apagado. Con `true` **y** correo configurado, el registro exige verificar el correo y la aprobación de un administrador |
| `REGISTRATION_ADMIN_EMAIL` | Quién recibe "hay una solicitud por aprobar" |
| `APP_PUBLIC_URL` | Base de los enlaces de los correos (la URL pública del frontend) |
| `PLATFORM_ADMIN_EMAILS` | Correos que **ya pueden entrar** y pueden aprobar. Separados por coma |
| `TURNSTILE_SECRET_KEY` | Opcional. Si está vacío, se omite el captcha (funciona igual en registro directo) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | La pareja del anterior, en el frontend, para mostrar el widget |

### Sin SMTP

Sin `MAIL_HOST` y `MAIL_FROM` el servidor **no simula** envíos, en ningún entorno salvo las pruebas automáticas (`NODE_ENV=test`). El registro no depende de eso: es directo y no manda correo (ver «Modo de registro»). Para el correo de aprobación:

- Sin correo configurado el flujo con aprobación no se activa, aunque `REGISTRATION_REQUIRE_APPROVAL` sea `true`. El registro y el login nunca responden 503 `MAIL_NOT_CONFIGURED`.
- `GET /admin/mail-status` devuelve `{ configured: false }` y el panel muestra el aviso.
- Aprobar sigue funcionando, pero la respuesta trae `mail: "not_configured"` y el panel dice que no se envió el aviso. La fila queda en `email_outbox` sin `sent_at`.

Solo las pruebas automáticas capturan los mensajes en memoria.

### Envío

El enlace de verificación se envía en el acto y no se guarda: en la base solo está su SHA-256. Dura 24 horas, es de un solo uso y un reenvío invalida el anterior (espera de 60 segundos, máximo 5 por hora). El resto de los correos entra en `email_outbox` dentro de la misma transacción que el cambio de estado, con `dedupe_key` para no repetir avisos, y se reintenta hasta 5 veces al abrir el panel.

## Endpoints

Todos bajo `/v1`.

- `POST /auth/register` (responde `status: "ACTIVE"` con la sesión; con aprobación activa, `status: "ACCEPTED"`) con `{ name, email, password, confirmPassword, storeName, mode, timezone?, contactPhone?, companyWebsite?, turnstileToken? }`
- `POST /auth/register/verify` con `{ token }`
- `POST /auth/register/resend` con `{ email }`
- `GET /admin/mail-status`
- `GET /admin/registrations?status=`
- `GET /admin/registrations/:id` (incluye historial)
- `POST /admin/registrations/:id/approve` → `{ status, userId, businessId, idempotent, mail }`
- `POST /admin/registrations/:id/reject` con `{ note? }`

## Panel

`/admin/registros`. En Más aparece «Solicitudes de registro» solo si `GET /v1/me` dice `platformAdmin: true`. Cada solicitud muestra tienda, persona, correo, tipo, zona horaria y teléfono. Aprobar y rechazar piden confirmación.

## Abuso

- Límite por IP en el alta (8 cada 15 minutos) y en el reenvío (5 cada 15 minutos).
- Campo oculto `companyWebsite`: si viene lleno, la API responde éxito y no guarda nada.
- Turnstile solo si se configura el secreto.
- Contraseña con bcrypt (coste 12), tope de 72 caracteres.
- El DTO de alta no acepta rol, `userId`, `businessId` ni prefijo (`whitelist` + `forbidNonWhitelisted`).

## Datos

Migración `20261212130000_b2_registration_approval`, aditiva:

- Crea el enum `RegistrationStatus` y las tablas `registration_requests` (con tienda, tipo, zona horaria y teléfono), `registration_decision_logs` y `email_outbox`.
- Agrega `doc_prefix` (nullable, `^[A-Z]{1,4}$`) a `sales` y `customer_payments`.
- Cambia el valor por defecto de `businesses.doc_prefix` a `'SG'`. No hace `UPDATE`: los negocios existentes siguen con `'DC'`.

## Pruebas

Contra PostgreSQL aislado (embedded-postgres), nunca contra producción:

```bash
cd backend
npx jest test/registration.e2e-spec.ts test/registration-throttle.e2e-spec.ts test/b2-doc-prefix.e2e-spec.ts src/identity/registration-policy.unit-spec.ts
```

Pantallas (interceptan `/v1`, no llaman a ningún servidor real):

```bash
npx playwright test e2e/registration-ui.spec.ts
```

## Para ponerlo en marcha

Este documento no autoriza ningún merge ni despliegue.

1. Cargar en el servicio del backend las variables `MAIL_*`, `REGISTRATION_ADMIN_EMAIL`, `APP_PUBLIC_URL` y `PLATFORM_ADMIN_EMAILS` (el correo con el que ya entra el administrador).
2. Opcional: Turnstile (secreto en el backend, site key en el frontend y un build nuevo). Con la site key, la CSP del frontend agrega `https://challenges.cloudflare.com` a `script-src` y `frame-src`; sin ella no lo permite.
3. Probar con un correo propio que no sea una cuenta: alta, enlace, Más › Solicitudes, aprobar, entrar, subir el logo en Mi negocio.

## Recuperación

- El alta respondió 503: no quedó solicitud. Reintentar cuando el correo esté configurado o el proveedor responda.
- El enlace no llegó: esperar 60 segundos y usar «Reenviar enlace».
- Aviso atascado: abrir el panel (reintenta la bandeja de salida) o revisar `email_outbox` donde `sent_at` es null.
- Dejar que un correo rechazado vuelva a registrarse, solo con respaldo y a conciencia, fuera de este cambio:

```sql
DELETE FROM registration_decision_logs WHERE request_id = '<uuid>';
DELETE FROM registration_requests WHERE id = '<uuid>' AND status = 'REJECTED';
```
