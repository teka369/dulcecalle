# Ventika Platform Super Admin

## Access and permissions

The Super Admin portal is opened from the VENTIKA logo on the sign-in screen (seven deliberate taps). The portal route can load without a store session, but it does not grant permissions: every API route validates the bearer token and checks the account against `PLATFORM_ADMIN_EMAILS`.

Set `PLATFORM_ADMIN_EMAILS` on the backend to one or more comma-separated addresses. Each address must belong to an existing `users` account. Sign in with one of those accounts at `/admin`.

The portal includes:
- Global counts for stores, users and signup requests.
- Searchable store directory with active/suspended and business-mode filters.
- Store detail with owner/member emails and operational record counts.
- Editing of store name and contact phone.
- Suspension and reactivation. A suspended store cannot use business endpoints; its operational and financial records remain intact.
- Registration review and approve/reject workflow.
- An append-only audit log for platform-admin store actions.

Permanent deletion is intentionally absent from the store manager. Suspension preserves financial traceability.

## Signup approval

New store registrations always require platform-admin approval in production, even if `REGISTRATION_REQUIRE_APPROVAL=false` is mistakenly present. The false override is available only in isolated development/test environments.

If SMTP is configured, the applicant must verify their email before the request becomes ready for approval. Without SMTP, the request is saved directly as `PENDING_ADMIN_APPROVAL`; no User or Business is provisioned until a Super Admin approves it. Manual review works without mail delivery.

## Emptying existing data without dropping the database

The reset script preserves the PostgreSQL schema, enum types and Prisma migration history. It keeps only accounts listed in `PLATFORM_ADMIN_EMAILS`; all business memberships are removed, all stores and signup requests are deleted, and administrators must sign in again.

It is **dry-run by default**. The output shows the destination as `host:port/database` (never the username or password), followed by the table counts:

```bash
cd backend
npm run db:reset-platform-data
```

An execution is refused unless `VENTIKA_DATA_RESET_TARGET` exactly matches the displayed destination. This second acknowledgement prevents a local `.env` that accidentally points at Neon or another remote database from being wiped unnoticed.

Only after checking the displayed host/database and reviewing the counts, execute it explicitly:

```bash
VENTIKA_DATA_RESET_TARGET="db-host:5432/db-name" \
VENTIKA_DATA_RESET_CONFIRM=DELETE_ALL_VENTIKA_STORE_DATA \
npm run db:reset-platform-data -- --execute
```

Replace the target with the exact `host:port/database` printed by the dry run. The script also refuses to run if the administrator allowlist is empty or no allowlisted admin account exists. It is never part of deployment. Take a Neon backup before any production reset.
