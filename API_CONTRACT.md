# VENTIKA — API contract

Conceptual REST `/v1`. Business domain implemented through M3: catalog, sales, cash, stats reads, and PWA HTTP (UUID). Settings, memberships admin, wipe, import, and sync remain later.
Auth (M2): register, login, refresh, logout. JWT is stateless.
Auth: Bearer. `businessId` comes from membership, not from the body.

Error envelope:

```json
{ "error": { "code": "INSUFFICIENT_STOCK", "message": "No hay suficiente stock." } }
```

`message` is the existing Spanish copy from `src/domain`. Clients may switch on `code`.

---

## 1. Error codes (stable)

| HTTP | code | When |
|------|------|------|
| 400 | `VALIDATION` | DTO (incl. any COP amount > `MAX_COP_AMOUNT` = 100.000.000 — `backend/src/shared/money.ts`) |
| 401 | `UNAUTHORIZED` | no/invalid token |
| 403 | `FORBIDDEN` | no membership for this business, or role cannot do this action |
| 404 | `NOT_FOUND` | member of this business, but this id is not here (also used for ids that belong to another tenant — do not leak) |
| 409 | `CLOSED_DAY` | `dayClosed` |
| 409 | `SESSION_ALREADY_CLOSED` | re-close |
| 409 | `INSUFFICIENT_STOCK` | |
| 409 | `ABONO_EXCEEDS_DEBT` | **No longer emitted since C04** (R4: an overpayment becomes saldo a favor). Kept so older clients still map it. |
| 422 | `ALLOCATION_INVALID` | C04: payment `target` sale/debt is unknown, of another customer/business, not open, or a split exceeds the amount / an open balance |
| 422 | `CREDIT_INSUFFICIENT` | C04: `credit/apply` or `credit/refund` above the customer's saldo a favor |
| 422 | `REMAINDER_CHOICE_REQUIRED` | C04: an online return leaves value after the customer's debts and the body has no `remainder` |
| 409 | `RETURN_EXCEEDS` | |
| 409 | `NEED_COST` | stock>0, cost 0, not gifted |
| 409 | `STOCK_VIA_MOVES` | patch stock |
| 409 | `KIND_LOCKED` | patch `kind` on a product with stock > 0 or any stock move (TICKET-A) |
| 200 | *(idempotent hit)* | same request_id; body = original resource |
| 429 | `RATE_LIMIT` | |
| 409 | `CONFLICT` | registration can no longer be approved or rejected |
| 403 | `EMAIL_NOT_VERIFIED` | signup password matches, mailbox not confirmed |
| 403 | `PENDING_APPROVAL` | mailbox confirmed, admin has not approved |
| 403 | `REGISTRATION_REJECTED` | admin rejected the signup |
| 403 | `REGISTRATION_EXPIRED` | verification link or request expired |
| 503 | `MAIL_UNAVAILABLE` | verification email could not be sent; nothing was stored for a brand-new signup |
| 503 | `MAIL_NOT_CONFIGURED` | el registro y el login ya no lo devuelven (el registro directo no usa correo). Queda en el catálogo de errores por compatibilidad |
| 400 | `CREDIT_NOT_AVAILABLE_FOR_MODE` | B3: the active business is `fashion` or `ledger`: fiado/parcial sales, `applyCredit`, abonos (`POST customers/:id/payments`), `credit/apply`, `credit/refund`, payment `review`, `balance-check` and `initial-debts` |
| 400 | `INVENTORY_NOT_AVAILABLE_FOR_MODE` | B3: the active business is `ledger`: product create/patch/archive/surtir/shrink/moves, product images, preparations, supplier create/patch and `suppliers/:id/surtidas` (product/supplier reads stay available) |
| 400 | `PREPARATIONS_NOT_AVAILABLE_FOR_MODE` | Combos and preparations exist only in `candy`: in `fashion`, `POST /v1/preparations` and creating (or patching to) `kind=combo` → «Los combos y preparaciones solo están disponibles en modo Dulcería.». In `ledger` the same routes answer `INVENTORY_NOT_AVAILABLE_FOR_MODE` |
| 400 | `VARIANTS_NOT_AVAILABLE_FOR_MODE` | B4: creating/editing/archiving sizes and colors (`products/:id/variants*`) outside `fashion` |
| 400 | `VARIANT_REQUIRED` | B4: sale line, surtir or shrink without `variantId` on a product that has active variants |
| 409 | `VARIANT_DUPLICATE` | B4: an active variant with the same size+color (case-insensitive) already exists |
| 409 | `VARIANTS_NEED_ZERO_STOCK` | B4: first variant on a product that still has stock without variants |
| 409 | `STOCK_DISTRIBUTION_MISMATCH` | B4: the rows of `variants/distribute` do not add up to the product's current stock |
| 400 | `APARTADOS_NOT_AVAILABLE_FOR_MODE` | B5: any `/v1/layaways*` route outside `fashion` |
| 409 | `LAYAWAY_NOT_OPEN` | B5: action on a delivered or cancelled apartado («Este apartado ya fue entregado.») |
| 409 | `LAYAWAY_BALANCE_DUE` | B5: Entregar with saldo > 0 |
| 400 | `LAYAWAY_AMOUNT_INVALID` | B5: deposit > total, abono > saldo, refund > paid |
| 409 | `LAYAWAY_ONLINE_ONLY` | B5: apartado write sent with `X-Offline-Replay` (online only) |
| 409 | `STOCK_RESERVED` | B5: shrink/ajuste leaving available (stock − reserved) < 0, archiving a variant/product with units held by active apartados, distributing stock while product-level apartados exist |
| 409 | `LEGACY_LINE_HAS_VARIANTS` | B4: return/void of a sale line made before its product had variants, sent without the target `variantId`; the client asks for the size/color and resends |
| 500 | `INTERNAL` | |

Duplicate request_id is **not** 409: it is 200 with the first result.

---

## 2. Auth & tenancy

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| POST | `/v1/auth/register` | no | **Registro directo (por defecto)**: crea usuario + negocio activo (`docPrefix` `SG`) + membresía `owner` y devuelve 201 `{ ok, status: "ACTIVE", user, business { id, name, mode, timezone }, accessToken, refreshToken }` (los mismos tokens que el login). Correo ya registrado: 409 `CONFLICT`. Sin SMTP ni Turnstile funciona igual. **Con aprobación** (solo si `REGISTRATION_REQUIRE_APPROVAL=true` y hay correo): solicitud de registro solamente, 201 `status: "ACCEPTED"`. Body: name, email, password, confirmPassword, storeName (2–80), mode (`candy`/`fashion`/`ledger`), timezone? (IANA, default `America/Bogota`, only settable here), contactPhone?. En el modo con aprobación no crea un User y no devuelve tokens; mismo cuerpo genérico if the email already exists, is rejected, or already has a live request. A live unverified request is not overwritten. An expired request, or one past its 7-day window, can be replaced. |
| POST | `/v1/auth/register/verify` | no | `{ token }`. Confirms the mailbox and moves the request to admin approval. Single-use, hashed at rest, 24h. Does not approve the account. |
| POST | `/v1/auth/register/resend` | no | `{ email }`. Generic `{ ok: true }`. Rota el token cuando la solicitud sigue sin verificar o venció (solo con aprobación activa). En registro directo responde `{ ok: true }` sin enviar nada; nunca 503. |
| POST | `/v1/auth/login` | no | access 15m + refresh 7d. A matching signup password (no User yet) returns `EMAIL_NOT_VERIFIED`, `PENDING_APPROVAL`, `REGISTRATION_REJECTED` or `REGISTRATION_EXPIRED` (403). A wrong password stays `401`. |
| GET | `/v1/admin/mail-status` | platform admin | `{ configured: boolean }`: real SMTP state, never simulated. |
| GET | `/v1/admin/registrations` | platform admin | Optional `status`. No password hashes. |
| GET | `/v1/admin/registrations/:id` | platform admin | Request plus decision history. |
| POST | `/v1/admin/registrations/:id/approve` | platform admin | One transaction: user + business (store name, mode, timezone, phone, `docPrefix 'SG'`, `modesConfig {}`, `configuredAt`) + owner membership. Repeating it is idempotent. Response `{ status, userId, businessId, idempotent, mail: "sent" \| "queued" \| "not_configured" }`. |
| POST | `/v1/admin/registrations/:id/reject` | platform admin | `{ note? }`. Idempotent if already rejected. |
| POST | `/v1/auth/refresh` | no | body `{ refreshToken }`; new access + refresh |
| POST | `/v1/auth/logout` | yes | `{ ok: true }`. Does **not** revoke JWTs |
| GET | `/v1/me` | yes | user + memberships |
| GET | `/v1/businesses` | yes | memberships only |
| POST | `/v1/businesses` | yes | new business, caller = owner |
| GET | `/v1/health` | no | Readiness: consulta la base de datos (`{ ok: true, db: "up" }`). Es el `healthCheckPath` de Render. |
| GET | `/v1/health/live` | no | Liveness: `{ status: "ok" }`. Sin JWT ni `X-Business-Id` y **sin acceso a la base de datos**. Lo usa el keepalive de GitHub Actions (07:00–21:00 COT). |

Customer portal (M5). Not a `User`. Business comes from the token, not `X-Business-Id`.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| POST | `/v1/customer-access/login` | no | `{ code, name }`; 10/min; generic fail |
| POST | `/v1/customer-access/refresh` | no | `{ refreshToken }` |
| POST | `/v1/customer-access/logout` | customer | `{ ok: true }`; does not revoke JWTs |
| GET | `/v1/customer/me` | customer | id, code, name, debt |
| GET | `/v1/customer/me/ledger` | customer | ledger without `unitCost` / extra ids |

Selector: header `X-Business-Id` must be a membership of the user. Do not send it when no business is selected.

**JWT**

- Access: 15m, `JWT_SECRET`. Refresh: 7d, `JWT_REFRESH_SECRET`, claim `typ: "refresh"`.
- Customer portal access: 15m, claim `typ: "customer"` + `businessId`. Customer refresh: 7d, `typ: "customer_refresh"`.
- Both secrets are **required** at boot. No fallback (no `dev-access-secret`).
- Refresh tokens and customer tokens are rejected as admin Bearer (`401 UNAUTHORIZED`).
- There is no denylist. Logout is client-side: delete stored tokens. An old refresh remains valid until expiry.

**403 vs 404**

- **A.** Caller is not a member of the selected business → `403 FORBIDDEN`.
- **B.** Caller is a member, id does not exist **in that business** (unknown id, or id of another business) → `404 NOT_FOUND`.
- Staff calling an owner-only route → `403 FORBIDDEN`.

---

## 3. Catalog

### Products
| Method | Path | Idempotent | Notes |
|--------|------|------------|-------|
| GET | `/v1/products` | | |
| GET | `/v1/products/:id` | | |
| GET | `/v1/products/:id/moves` | | stock history |
| POST | `/v1/products` | requestId | create; may include opening stock |

**CreateProductDto** (client may send):

- name, price, stock?, avgCost?, lowStockAt?, **gifted?**, **category?** (≤ 60 chars; empty → `"General"`), **description?** (≤ 240 chars or `null`; empty → `null`), requestId

Server sets: id, businessId, avgCost (0 if gifted), inicial move, **not** cash.

Reject: stock>0 and avgCost<=0 and gifted≠true → `NEED_COST`.  
Reject: client `id`, `businessId`.

No PATCH stock. PATCH name/category/description/price/lowStockAt/sellable/kind only (`category` and `description` follow the same limits and trimming as create; `description: null` clears it).

Product JSON carries `description: string | null` (migration `20261221120000_fashion_public_catalog_and_description`). The API accepts `category` and `description` in any mode; the app only shows them in `fashion`.

The gifted note written on the `inicial` move is now «Me lo regalaron» (older rows keep «Me lo regalaron / costo desconocido»; no data was rewritten). «No conozco el costo todavía» is a client choice, not an API flag: the product is created with `stock: 0`, no cost and `gifted` unset, and the units come later through `surtir` with their real cost.

**Product kind (TICKET-A).** Every product JSON carries `kind: "standard" | "combo"`
(clients must treat a missing `kind` as unknown — older servers).

- `CreateProductDto.kind?` (default `standard`). `kind=combo` **forces** `sellable=false`
  whatever the client sent. DB CHECK `products_combo_not_sellable` enforces it too.
- A combo is never sold: `POST /v1/sales` with a combo line → 400 `VALIDATION`;
  the portal catalog only lists `sellable=true AND kind=standard`.
- `PATCH kind` → 409 `KIND_LOCKED` once the product has stock > 0 or any stock move
  (kind changes cost semantics). `PATCH {sellable:true}` on a combo → 400.
- `POST /v1/preparations` (and `kind=combo` on create/patch) is a `candy`-only feature: `fashion` → 400 `PREPARATIONS_NOT_AVAILABLE_FOR_MODE`; `ledger` → 400 `INVENTORY_NOT_AVAILABLE_FOR_MODE`. In `candy` the source must be `kind=combo`, otherwise 400
  "Solo se prepara desde un combo." Cost rules unchanged (lot value; excess rejected;
  weighted average on the target; same `Idempotency-Key` applies once).
- Cost semantics stay keyed on `sellable=false` (lot value in `avgCost`), so legacy
  non-sellable `standard` insumos behave exactly as before.
- Backfill (manual, never automatic, not part of `migrate deploy`):
  `backend/migration/combo-kind.ts list` (read-only candidates) and
  `apply --ids=… --confirm` (only `standard`+`sellable=false` rows; refuses prod-looking envs).

### Apartados (B5, fashion) — see `APARTADOS.md`

`GET/POST /v1/layaways`, `GET /v1/layaways/:id`, `POST /v1/layaways/:id/{payments,ready,deliver,cancel}`. Online only, Idempotency-Key on every money write. Products and variants carry `reserved` (units held by active apartados); `POST /v1/sales` rejects selling reserved units (409 `INSUFFICIENT_STOCK`). Numbers: `DC-AP-0001` / `SG-AP-0001` (business docPrefix, 4 digits). A delivered apartado whose sale was voided stays `entregado` and carries `saleVoid: { reversalId, number, occurredOn }`.

**B7 — libreta de ingresos (ledger only, online only).** `GET/POST /v1/income-entries` (filters `from`, `to`, `category`, `method`; the list answers `{ entries, totals, rows, truncated }`), `GET /v1/income-entries/:id`, `GET /v1/income-entries/categories`, `GET /v1/income-entries/export.csv` (`;`, BOM), `POST /v1/income-entries/:id/reverse` (owner; optional `replacement` = correction), `GET /v1/income/stats?from&to`, `GET/POST/PATCH /v1/tax-rates` (writes owner-only; no delete). Body `{ amount, category, method, businessDate?, description?, taxRateIds? }`; the server computes gross/tax/net (half-up once per entry). Errors: 400 `INGRESOS_NOT_AVAILABLE_FOR_MODE`, 409 `INCOME_ALREADY_REVERSED`, 409 `INCOME_ONLINE_ONLY`, 422 `IDEMPOTENCY_MISMATCH`. Numbers `{docPrefix}-IN-0001` (DC-IN / SG-IN, 4 digits). A reversal is booked on the business day it is made (never the original day), carries `reversalOfId`, and both entries expose the link (`reversalOf` / `reversedBy`); period stats count each on its own date; `count` excludes reversals. See LIBRETA.md.

### Variants (B4, fashion) — see `VARIANTES.md`
| Method | Path | Idempotent | Notes |
|--------|------|------------|-------|
| POST | `/v1/products/:id/variants/distribute` | requestId | `{ variants: [{ size?, color?, stock }] }`; first variants of a product with stock: Σ stock must equal `products.stock` (409 `STOCK_DISTRIBUTION_MISMATCH`); atomic, no cash, adjust moves with `variantId` |
| POST | `/v1/products/:id/variants` | requestId | `{ size?, color?, sku?, stock?, unitCost? }`; opening stock = «inicial» move with `variantId`, no cash |
| PATCH | `/v1/products/:id/variants/:variantId` | | size/color/sku only; stock only through moves |
| POST | `/v1/products/:id/variants/:variantId/archive` | | owner; only at stock 0 (409 `VARIANT_HAS_STOCK`); row lock vs concurrent surtir. A return/void to an archived variant reactivates it (#59) |

Product JSON carries `variants: [{ id, productId, size, color, sku, stock, archivedAt }]` (active only; `[]` without variants).
`SaleLineDto.variantId?`, `SurtirDto.variantId?`, `ShrinkDto.variantId?`; sale/return lines and stock moves echo `variantId` only when set.
Sale payload hash includes `variantId` per line **only when present**, so pre-B4 hashes are unchanged.

### Public catalog (fashion, no PIN)

Owner-managed link that lets anyone read a product list. It is **not** the customer portal (code + PIN, `/v1/customer/*`) and exposes no financial or internal data. Screens: `CATALOGO.md`.

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET | `/v1/business/public-catalog` | owner/staff + `X-Business-Id` | `{ enabled: boolean, token: string \| null }` |
| POST | `/v1/business/public-catalog/enable` | owner | Sets `enabled = true` and creates a token if there is none (an existing one is kept). Same body shape as GET. 20/min |
| POST | `/v1/business/public-catalog/rotate` | owner | New token; the old one stops working at once. Keeps `enabled` as it was. 20/min |
| POST | `/v1/business/public-catalog/disable` | owner | Sets `enabled = false`; the token is kept, so enabling again gives the same link. 20/min |
| GET | `/v1/public/catalog/:token` | **none** (no JWT, no `X-Business-Id`) | Public read, 60/min per IP. Headers `Cache-Control: private, max-age=30` and `X-Robots-Tag: noindex` |

- The four `/business/public-catalog*` routes need `fashion`; other modes → 400 `VARIANTS_NOT_AVAILABLE_FOR_MODE` (same feature gate as sizes and colors). Staff may only read; enable/rotate/disable are owner-only (403 otherwise).
- Token: 24 random bytes, base64url (32 chars), stored in `businesses.public_catalog_token` (unique).
- `GET /v1/public/catalog/:token` → 404 `NOT_FOUND` for an empty or > 128-char token, an unknown or rotated token, or a business that is not `fashion`; **410 `LINK_REVOKED`** «Este catálogo no está disponible por ahora.» when the catalog is disabled.
- Response `200`:

```json
{ "business": { "name": "…", "logoUrl": "…|null", "timezone": "America/Bogota" },
  "generatedAt": "ISO-8601", "timezone": "America/Bogota",
  "products": [ { "id": "…", "name": "…", "category": "General", "description": "…|null", "price": 120000,
                  "available": 5,
                  "images": [ { "url": "…", "position": 0, "isPrimary": true } ],
                  "variants": [ { "size": "40", "color": "Negro", "available": 2 } ] } ] }
```

- Only active (`archived_at IS NULL`), `sellable`, `kind = standard` products, ordered by name. `business.name` is `displayName` when set, otherwise `name`.
- `available` = stock − units held by active apartados (never below 0), per product and per variant; variants with 0 available are left out. No cost, physical stock, reserved units, SKU, ids of variants, customers or sales are returned.

### Customers
POST name, phone?. `Idempotency-Key` required (M6.0). Debt starts at 0. `code` (`DC-NNNN`) is assigned by the server, including archived, never reused. Client must not invent a code. Same requestId → same customer. Initial debt is a **separate** POST.
`GET /v1/customers/:id/ledger` → customer + initials + sales (with lines/returns) + payments.

### Suppliers
name, phone?, notes?. `Idempotency-Key` required (M6.0). Same requestId → same supplier. No CxP. `GET /v1/suppliers/:id/surtidas` → surtir history.

---

## 4. Sales + cash (first BC)

### Create sale
`POST /v1/sales`  
Header: `Idempotency-Key` = requestId (required).

**CreateSaleDto**

```
lines: [{ productId, qty, unitPrice? }]
paymentKind: paid | partial | credit
customerId?: uuid   // required partial/credit
amountReceived: integer
method?: Efectivo | Nequi | Transferencia   // required if amountReceived > 0 (B3: Transferencia = Bancolombia/transferencia)
note?:
```

Server computes: saleTotal, credit, line unitCost from **current** product.avgCost, stock decrement, cash_move if amountReceived>0, debt if credit>0, occurred_on.

**Forbidden in DTO:** businessId, unitCost, stock, customer.debt, saleTotal, credit.

Response: sale + lines. Repeat key → same sale, no extra stock/cash.

### List / get
`GET /v1/sales?from&to` (filter `occurred_on`)  
`GET /v1/sales/:id`

No PATCH/DELETE.

### Payments
`POST /v1/customers/:id/payments`  
Dto: `amount, method, note?, occurredAt?, target?, overflow?` + `Idempotency-Key`. cash_move kind=`debt_collect`.

C04 (SPEC-C04 v3.2): the payment is imputed under the business advisory lock and written to `debt_allocations`.
- `target` omitted or `{mode:"fifo"}` → oldest first (`occurredOn, createdAt, id`).
- `{mode:"sale", saleId | saleRequestId}` → that sale first; the rest by `overflow` (`fifo` default, or `credit`). A sale already settled → 201 with `adjusted: true` (money follows `overflow`).
- `{mode:"split", targets:[{saleId|initialDebtId, amount}]}` → each target ≤ its open balance and Σ ≤ amount, else 422 `ALLOCATION_INVALID`.
- **Overpay (R4):** amount > debt is accepted (201). Debt goes to 0 and the excess is saldo a favor (`creditBalanceAfter`). The server no longer rejects amount > debt with `ABONO_EXCEEDS_DEBT`.
- Response adds `allocations[]` (`targetType, saleId, initialDebtId, amount, openBefore, openAfter, mode`), `debtBefore, debtAfter, creditBalanceAfter, adjusted`. A replay (same key) returns the same snapshot.
- C02 hash: `customerId, amount, method, note` + `{target, overflow}` only when the target is not FIFO (so an omitted target and `{mode:"fifo"}` hash the same as pre-C04 rows). `occurredAt` is not hashed (C03).

C04 also adds: `POST /v1/customers/:id/credit/apply` `{amount, target?}` (no cash move; C09-PR3.1: the response and its replay carry `receipts: [{ id, kind: "allocation", number: "DC-I-…", verifyCode }]`, a replay never emits or takes a number; C09-PR3.5: if the arrival business day's caja is already closed, including a close that commits while the request waits on the business lock, it is 409 `CLOSED_DAY` with the same copy as reversals and writes nothing: no DC-I-, no number, no allocation; it never moves to another day), `POST /v1/customers/:id/credit/refund` `{amount, method, note?}` (owner; allowed when today is not closed; if no session exists it is opened atomically unless an older open session must be carried; cash_move out `reembolso_saldo`), `POST /v1/customers/:id/payments/:paymentId/review` (owner; marks an adjusted abono reviewed), `GET /v1/customers/:id/balance-check` (owner, read-only). Sales accept `applyCredit: true` (online only). `GET /v1/sales/:id` and the ledgers add `openBalance` and allocations; customers add `creditBalance`.

### Cash sessions
`POST /v1/cash/sessions` Dto: `{ openingFloat? }` → unique day, second call returns existing. `openingFloat` is optional for compatibility; omission (and legacy clients' prefilled `0`) inherits the last reliable physical close or creates a session with `openingFloatKnown=false`. Manual opening is one tap with no amount. Session responses also include `openingFloatKnown`, `openedAutomatically` and `carriedEfectivo`; an assumed prior balance is transferred through `carriedEfectivo`, not by treating it as a physical opening float. The first eligible money movement also creates and links today's session in the same transaction when no older session remains open. If an older session is still open, preserve the pending/carry flow instead of creating a second open session.  
`POST /v1/cash/sessions/:id/close` Dto: `{ countedEfectivo }` → stores the physical count; it computes `difference` only when the effective starting balance is known. With an unknown base, `expectedEfectivo` and `difference` remain null, while `closingCount` establishes the next session's known starting basis. An assumed carry never stores a physical `closingCount` or a fabricated zero difference.  
`GET /v1/cash/today` → session + expected buckets (Efectivo vs Nequi). C07: + top-level `expectedEfectivo` / `expectedNequi` (same computation as the cierre: opening + carried + Σ Efectivo in − Σ Efectivo out; Nequi never counts). `expected.efectivo` and `expected.total` are null while the physical opening basis is unknown. **B3:** `Transferencia` moves are in no bucket: a transfer changes neither expected efectivo nor Nequi; caja aportes/retiros only accept `Efectivo | Nequi` and `refType` / `refId` / `note` on each move (`reverso` moves point to their reversal).

### Cash moves (read)
`GET /v1/cash/moves?date=` or `?from&to` (`occurred_on`).

### Aporte / retiro (when cash module expands)
`POST /v1/cash/aportes` `{ amount, method, requestId }`  
`POST /v1/cash/retiros` same.  
Kinds on cash_moves, not new tables. Aporte/retiro auto-open today's session when appropriate; an older pending session is preserved for carry.

---

## 5. Inventory (after first BC)

`POST /v1/products/:id/surtir` qty, unitCost, totalCost, method, supplierId?, requestId. Today only (`occurred_on` = today). Cash `compra` if total>0. Reweights avg_cost.

`POST /v1/products/:id/shrink` reason: me_lo_comi \| regalar \| perdido \| adjust, qty, note, requestId (and `variantId` when the product has variants).

- `me_lo_comi` is `candy` only: any other mode → 400 `VALIDATION` «El motivo «Me lo comí» solo aplica en modo Dulcería.».
- `adjust` requires a non-empty `note` (trimmed): otherwise 400 `VALIDATION` «Escribe una nota explicando el ajuste.». The `fashion` app offers it as «Ajuste» (and also requires a note for «Perdido / dañado»).

There is no separate adjust endpoint: `adjust` is just a shrink reason. No client `createdAt` in the past (Dexie tests only).

---

## 6. Returns

`GET /v1/sales/:id/refund-preview?amount=N` (B4.2, read-only): how a refund of `N` COP would be split by method → `{ amount, method, parts: [{ method, amount }] }`. Same calculation as the return (layaway sales: each method's remaining net, preferred method first, never above a method's net; other sales: one part by the sale's method). 400 on a non-positive/non-integer amount, 404 for another business's sale.

`POST /v1/sales/:id/returns`  
Dto: `{ lines: [{ saleLineId, qty, variantId? }], requestId, note?, remainder?: "refund" | "credit" }`  
**B4 legacy lines:** if the sale line has no variant and its product has active variants now, `variantId` (per line) is required: it must be an active variant of that product and business (404 otherwise); without it 409 `LEGACY_LINE_HAS_VARIANTS`. The variant and the product go up together and the stock_move and the return line carry that `variantId`. Ignored for lines sold with a variant and for products without variants. Money unchanged.  
Server: remaining qty, snapshots from the **sale line** (not current catalog), `splitReturnSettlement` from DOMAIN. C04 (decision 6): the value lowers the customer's debt up to `customer.debt` — **this** sale's open balance first, then the other open debts FIFO; the rest is a cash refund on the original sale method (`remainder: refund`) or saldo a favor (`remainder: credit`). With a customer and a rest > 0, `remainder` is required online (422 `REMAINDER_CHOICE_REQUIRED`); an `X-Offline-Replay` sync without it becomes saldo a favor + `needsReview`. Walk-in sales always refund. Response adds `toCredit`, `remainderMode`, `needsReview`, `allocations[]`. stock_move `devolucion` does **not** reweight avg_cost. cash_move if refund>0. Original sale untouched. Hits **today’s** `occurred_on`, not the sale’s day.

A voided sale (C07) accepts no more returns: 409 `ALREADY_REVERSED`.

---

## 6b. Reversals (C07, SPEC-C07 §8)

All **owner only** (staff 403), **online only**, Idempotency-Key required (C02 hash; same key + other body → 422). Nothing is ever deleted or overwritten: each reversal is a `reversals` row plus compensating rows (`debt_allocations` with `source_type = reversal` / `mode = reversal`, signed, with `origin_source_type/id` = whose money moves; `cash_moves` kind `reverso` out by the original method in **today's open** caja; `stock_moves` reason `anulacion`).

| Method and path | Body | Answer |
|---|---|---|
| `POST /v1/sales/:id/void` | `{ reasonCode, reasonText?, confirmOld?, requestId?, source?, lines?: [{ saleLineId, variantId }] }` — B4: `lines` gives the target variant of each affected line sold before its product had variants (same rules as returns; dryRun included). `lines` enters the payload hash only when present. | 201 Reversal + `effects`, `warnings[]` |
| `POST /v1/customers/:id/payments/:paymentId/reverse` | same | same |
| `POST /v1/customers/:id/payments/:paymentId/correct` | + `replacement { customerId, amount, method, note?, target?, overflow?, requestId }` (requestId ≠ the reversal key) | + `replacementPayment` (`replaces_payment_id` = original) |
| `GET /v1/reversals?from&to&limit&cursor` | | paged list (`X-Has-More` / `X-Next-Cursor`) |
| `GET /v1/reversals/:id` | | reversal + `voucher` (§6 data, `contentHash` sha256) |

`reasonCode`: `error_digitacion | cliente_equivocado | monto_equivocado | duplicado | devolucion | otro`; `reasonText` 5–280 after trim, required only with `otro`. `?dryRun=true` → 200 `{ dryRun, effects, warnings, blockers }`, writes nothing, takes no number, never reads or registers the key. On `correct?dryRun=true` the response also carries `replacementPreview { customerId, amount, method, cashMove { direction: "in", kind: "debt_collect", method, amount, sessionId }, debtBefore, debtAfter, creditBefore, creditAfter, expectedEfectivoAfter, expectedNequiAfter }` — the replacement abono applied after the reverso (C04 allocation; same customer starts from the post-reverso balances); `expected*After` net the reverso and the new abono (null without an open caja). `effects` / `after` stay those of the reverso (I-R12).
Errors: 400 `VALIDATION`, 403, 404, 409 `ALREADY_REVERSED` / `CLOSED_DAY` (today closed) / `CASH_SESSION_REQUIRED` (money moves and no open caja today) / `CONFIRM_OLD_REQUIRED` (original > 30 days) / `CREDIT_ALREADY_REFUNDED` (the saldo a favor the abono created was already paid back in cash), 422 `NOTHING_TO_VOID` (sale fully returned) and C02 mismatch. Warning `EXPECTED_CASH_NEGATIVE`.
Read side: `GET /v1/sales`, `GET /v1/sales/:id`, `GET /v1/customers/:id/ledger` carry `reversal` (or `null`) per sale and per abono (+ `replacesPaymentId` / `replacedByPaymentId` on abonos); `GET /v1/customer/me/ledger` carries `reversal { number, reasonCode, createdAt }` only (no free text, no author).
Stats: a reversal counts on **its** day (`anulado`, `anuladoCount`, `reversosCount`; Ventas, Recibido and Ganancia net of it); a closed day never changes.

---

## 6c. Receipts (C09-PR2, SPEC-C09 §3.2/§7)

Every created sale (with or without customer), abono and devolución gets exactly one receipt, written in the same transaction (I-C1). `POST /v1/sales`, `POST /v1/customers/:id/payments`, `POST /v1/sales/:id/returns` (and their replays, which return the identical refs) plus `replacementPayment` of «corregir» carry `receipts: [{ id, kind, number, verifyCode }]`. Numbers: sale `DC-`, payment `DC-P-`, return `DC-D-` (sequence per business). **B2:** `DC` is the business `docPrefix`; businesses created after B2 use `SG` (`SG-000001`, `SG-P-…`, `SG-R-…`, `SG-I-…`), existing businesses keep `DC`. Sales and payments freeze the prefix they were created with (`doc_prefix`; NULL = legacy `DC`), so a later prefix change only affects new documents; receipts already store the full number. `verifyCode`: 10 chars of `23456789ABCDEFGHJKMNPQRSTVWXYZ`, globally unique.

- `GET /v1/receipts?customerId&kind&from&to&limit` (owner + staff) → array, newest first: `{ id, kind, number, customerId, sourceType (sale|customer_payment|sale_return), sourceId, verifyCode, hashPrefix, status, createdAt }`. `from`/`to` are `YYYY-MM-DD` and filter by the receipt's **issue date** (`createdAt`) taken as a business day in the business zone (`-05:00`), not by the operation's day; `limit` 1–500 (default 100).
- `GET /v1/receipts/:id` (owner + staff) → the same plus `prevReceiptId`, `snapshot`, `contentHash`. Other business → `404`.
- `snapshot` is canonical (keys sorted, COP as integer strings, `createdAt` ISO with the business offset, e.g. `-05:00`); `contentHash = sha256(canonical(snapshot))` hex, `hashPrefix` = first 8. Every snapshot also carries `occurredOn` (`YYYY-MM-DD`, the operation's business day), so the operation day is always readable even though the filters use the issue date. A sale without customer has `internal: true`, `customer: null` and null balances; it never reaches a portal.
- `status` is derived: `reemplazado` (a newer version points at it), `anulado` (its sale/abono has a reversal), else `vigente`. Rows are insert-only (DB trigger, wipe included).
- **PR3 — `allocation`** (`sourceType: "allocation"`, `sourceId` = the `debt_allocations.groupId`): emitted with every distribution that writes rows — abono, sale with `applyCredit` (credit_apply), return (FIFO / saldo a favor) and reversal. Numbered as an annex of the receipt that caused it: `DC-P-000010/D1`, `DC-000005/D1`, `DC-D-000002/D1`, `DC-R-000003/D1`. **PR3.1 (C09-QA-01):** saldo a favor applied on its own (`POST /v1/customers/:id/credit/apply`, no parent operation) gets its own number from the per-business sequence `imputation`: `DC-I-000001`, `DC-I-000002`… (`parent: null`), and its snapshot also carries the customer's `debtBefore`, `debtAfter`, `creditBefore`, `creditAfter` (it is a link of the I-C3 chain). **PR3.2:** a DC-I- reads `anulado` (derived; the receipt is never edited) when reversals compensated all of its credit_apply rows, and stays `vigente` when only part was compensated; in both cases `related` (owner and portal detail) also lists the compensating reversal's receipts (`DC-R-…`, `DC-R-…/D1`). Snapshot: `parent {receiptId, kind, number}`, `adjusted`, `lines [{targetType sale|initial_debt|credit, saleId, saleNumber, initialDebtId, amount, openBefore, openAfter}]` (signed amounts; credit lines have null open balances), `toObligations`, `toCredit`, `creditUsed`. It reads `anulado` when its abono/sale is reversed.
- **PR3 — `reversal`** (`DC-R-…`, `sourceType: "reversal"`): `original {type, id, number, receiptId}`, `reasonCode` (label only, never `reasonText`), `debtBefore/After`, `creditBefore/After` (null without customer: internal), `cashOut {method, amount} | null`, `stock [{productName, qty}]`, `replacementPaymentNumber` («corregir»). The original receipt is never edited; it reads `anulado`. `dryRun` emits nothing. **PR5.2:** also `compensates [{receiptId, number, amount}]`: the DC-I- this reversal compensated and by how much (frozen in the same transaction; `[]` when none).
- **PR5.2 (Tester C09-PR5-T01) — status survives «Borrar datos».** `DELETE /v1/business/data` deletes `reversals` and `debt_allocations` (and sales, payments, customers…) but keeps `receipts`, `receipt_acknowledgements` and `receipt_links`. The one shared derivation (owner list/detail, portal list/detail, public verify) therefore also reads the insert-only receipts: a sale/abono and its `/Dn` annexes read `anulado` when a `DC-R-` names it in `original.id`; a DC-I- adds up the `compensates` of the DC-R- of its customer (for reversals emitted before PR5.2 it falls back to the `debt_allocations` replay, which the wipe removes) against its own `toObligations`. `related` comes from receipts only. Status and `related` are the same before and after the wipe. No migration; no receipt is ever written by a read.
- `POST /v1/sales/:id/void`, `POST …/payments/:paymentId/reverse|correct` (and replays) and `GET /v1/reversals/:id` carry `receipts` (reversal first, then its annex); POST responses of payments/sales/returns list the parent first, then its annex. `GET /v1/receipts/:id` adds `related: [{id, kind, number}]` (the other receipts of the same operation).

### 6d. Portal receipts and confirmations (C09-PR4, SPEC-C09 §3.3/§5/§7)

Customer token only (the existing code + PIN portal login; business and customer come from the token, `X-Business-Id` is ignored). Another customer's, an internal (no customer) or another business's receipt → `404`. No token / owner token / bad token → `401`.

- `GET /v1/customer/me/receipts` → own receipts, newest first: `{ id, kind, number, status, ackState, verifyCode, hashPrefix, issuedAt }`. `issuedAt` is the exact issue time in Bogota (`…T10:15:42.123-05:00`).
- `GET /v1/customer/me/receipts/:id` → the same plus `snapshot`, `contentHash`, `related` (own receipts of the same operation) and `acks: [{ kind, receiptHash, note, at }]`.
- `POST /v1/customer/me/receipts/:id/ack` `{ kind: "acknowledged" | "reported_issue", receiptHash, note? }` → `201 { id, receiptId, kind, receiptHash, channel: "portal", note, claimId, at }`. `receiptHash` must equal the receipt's `contentHash`, else `409 RECEIPT_HASH_MISMATCH` (the customer saw another version). `acknowledged` («Reconozco esto») is idempotent per receipt + hash: a repeat returns `200` with the same row. `reported_issue` («Hay un error») needs `note` (5–280 after trim); `claimId` stays `null` until C08-PR3 creates the claim. Throttle 20/min. **Evidence only:** never changes debt, saldo a favor, caja or stock (I-C5). Rows are insert-only.
- `ackState` (derived, one shared derivation for every reader): `pending | acknowledged | reported`. **A dispute stays in reconciliation (P-C09-14):** any open `reported_issue` keeps `reported`, even if a later `acknowledged` arrives (both rows are kept, insert-only); otherwise `acknowledged` if there is one; otherwise `pending`. A report closes only when it is resolved (owner or C08); no resolution exists yet, so today every report stays open. A later «Reconozco esto» after a report is still recorded (`201`). Owner `GET /v1/receipts` items and `GET /v1/receipts/:id` carry it; the owner detail adds `acks: [{ id, kind, receiptHash, note, channel, claimId, at }]`.
- Ledger (§7): owner `GET /v1/customers/:id/ledger` and portal `GET /v1/customer/me/ledger` add `receiptId` and `ackState` to every sale, abono and devolución, and `number` (portal: sales and abonos; both: returns, `DC-D-…` from the receipt). Movements before PR2 have `receiptId: null`.

### 6e. Receipt links and public verification (C09-PR5, SPEC-C09 §3.4/§4/§5/§7)

- `POST /v1/receipts/:id/links` (owner/staff, `Idempotency-Key` required) → `201 { id, url, path, expiresAt }`. `path` is `/cliente/comprobante/<token>`; `url` = `PORTAL_ORIGIN` (default `https://ventikaa.vercel.app`) + `path`. The token is 32 random bytes (`crypto.randomBytes`, base64url, 43 chars); only `sha256(token)` is stored and no server secret is used (no `RECEIPT_LINK_SECRET`, no `JWT_SECRET` fallback). The `url` is returned only in this response. **Every call mints a new link with a new token, even with the same `Idempotency-Key`** (kept as `request_id` for audit only; no dedupe, no `IDEMPOTENCY_MISMATCH`): earlier links stay valid until their own 48 h (Jefecito, PR5). `expiresAt` = creation + 48 h. An internal receipt (no customer) → `422 RECEIPT_NOT_SHAREABLE` (T5); another business's / unknown receipt → `404`.
- `POST /v1/receipt-links/:id/revoke` (owner only; staff `403`) → `201 { id, state: "revoked", revokedAt }`. Idempotent (keeps the first `revokedAt`). Another business's link → `404`.
- Owner `GET /v1/receipts/:id` adds `links: [{ id, state: active|used|expired|revoked, createdAt, expiresAt, usedAt, revokedAt }]` (never the token or its hash).
- **C09-PR5.1 (C09-INV-02) — client IP and PIN caps.** Every per-IP throttle (the Nest throttler on all routes, including `login`/`link-login` 10/min and `verify` 10/min, and the portal `ipcode`/`ip` PIN buckets) keys on the real client IP: the `CF-Connecting-IP` header (env `CLIENT_IP_HEADER`, default `cf-connecting-ip`, `off` disables it), trusted only when the socket peer is a private proxy address and the value is exactly one valid IP; otherwise `req.ip`. **PR5.2 (Tester C09-PR5-T02):** `trust proxy` trusts private/loopback subnets (10/8, 172.16/12, 192.168/16, 100.64/10, 127/8, ::1, fc00::/7), not a hop count (`TRUST_PROXY_HOPS` is gone): behind Render `req.ip` is the first non-private `X-Forwarded-For` entry from the right; when the direct socket peer is **public**, `X-Forwarded-For` and `CF-Connecting-IP` are both ignored and the socket IP is the key. `X-Forwarded-For` entries sent by the client never pick the bucket. The portal PIN check adds a hard cap per typed code and store scope from any IP: 10 guesses per 15 min, then the same `429 "Demasiados intentos. Espera un momento."` (unknown codes follow the same schedule: no oracle). `link-login` shares it.
- `POST /v1/customer-access/link-login` (public) `{ token, pin }` → `201` = the `login` body + `receiptId`. The link fixes business and customer (no `code`/`businessId` in the body; extra fields → `400`). The PIN check **is** the portal login: same `ipcode`/`ip` counter and limit, same soft cap, one bcrypt compare, same `401 "No pudimos identificarte."` (wrong or malformed PIN, archived customer, unknown or malformed token — no oracle), same `429 "Demasiados intentos. Espera un momento."`. HTTP throttle 10/min like `login`. The PIN is checked first: without the right PIN a used / expired / revoked link gets the same generic `401` as an unknown token (no state oracle). With the right PIN, a used / expired / revoked link → `410 LINK_USED | LINK_EXPIRED | LINK_REVOKED` with the W3 copy (no session is kept). Spent only by a successful login, atomically (two concurrent → one `201`, one `410 LINK_USED`); failures never spend it.
- `GET /v1/receipts/verify/:code` (public, no token) → `200 { valid: true, kind, number, amount, createdAt, businessName, status, hashPrefix }` only — no customer, lines, balance, ids or other receipts. Case, spaces and dashes are ignored (`XXXX-XXXX-XX`). Unknown **and** malformed codes → the same `404 { error: { code: "NOT_FOUND", message: "No encontramos ese código. Revisa que esté bien escrito." } }`. Every answer takes at least 250 ms (same time found / not found). Own throttle 10/min per IP → `429`. `amount`: sale `total`, payment `amount`, return `value`, allocation `|toObligations| + |toCredit|`, reversal = the amount of the receipt it cancels. `createdAt` and `businessName` come from the frozen snapshot. `status` is the derived `vigente | reemplazado | anulado`. Internal receipts verify too (same minimal shape).

## 7. Initial debt

`POST /v1/customers/:id/initial-debts` `{ amount, note?, requestId }`  
No cash, no stock, no sale. Increases debt. Skips closed-day lock (carga inicial).

The $45.200 live debts (dump `544b330b-…`, owner-confirmed) are rows here after import — never POST them as sales. Do not round to 45000.

---

## 8. Expenses

`POST /v1/expenses` `{ amount, category, method, note?, requestId }`  
Txn: expense + cash_move kind=expense.

`GET /v1/expenses?from&to`

---

## 9. Stats (M3)

`GET /v1/stats?period=hoy|semana|mes`  
Computed in **business timezone** on `occurred_on`. Formulas = DOMAIN.md §16.  
Ventas brutas; Devoluciones separate; Ganancia = sale margins − return margins; Por cobrar = Σ debt now (includes initial debts); Gasté = expenses; Invertí = cash_moves compra; Recibido does not subtract refunds. **B3:** `recibidoTransferencia` sits next to `recibidoEfectivo` / `recibidoNequi` (dinero recibido, never caja). **B5:** apartado deposits/abonos count in `recibido` (and per method) on their day, refunds subtract; new `recibidoApartados`. The sale created by Entregar counts in `ventas`/`ganancia` on its day but never again in `recibido` (no cash move at Entregar; per-method figures come from the apartado payments). `stockBajo` in fashion: products with a variant ≤ `modesConfig.fashion.lowStockThreshold` (default 2) or all out; candy keeps `stock ≤ lowStockAt`.

No extra BI. The PWA stats page reads this endpoint.

---

## 10. Who may call what (owner vs staff)

| | staff | owner |
|--|-------|-------|
| sales, payments, inventory, returns, expenses, open/close caja | yes | yes |
| initial debt | yes | yes |
| archive product/customer | no | yes |
| reversals (void sale, reverse/correct abono, list, voucher) | no | yes |
| memberships, wipe, import | no | yes |
| public catalog: read status | yes | yes |
| public catalog: enable / rotate / disable | no | yes |

---

## 11. DTO trust boundary

| Client | Server |
|--------|--------|
| qty, unitPrice override, paymentKind, method, amountReceived, gifted flag, countedEfectivo, openingFloat, **stock + avgCost only on product create** | unitCost on sale/return, live stock, debt, avgCost after surtir, occurred_on, businessId, expected buckets, difference, return split |

---

## 12. Idempotency header

All economic POST (and `POST /v1/products`): header `Idempotency-Key: <uuid>` required.

If the body also has `requestId`, it **must equal** the header or the call is `400 VALIDATION`.

Stored on the owning row (`sales.request_id`, `customer_payments.request_id`, `initial_debts.request_id`, `expenses.request_id`, `stock_moves.request_id`, `sale_returns.request_id`, `cash_moves.request_id` for aporte/retiro). Unique per business. Kept forever.

Dexie `product.create` has **no** requestId today. The API still requires the header. Do not change Dexie in this phase.
