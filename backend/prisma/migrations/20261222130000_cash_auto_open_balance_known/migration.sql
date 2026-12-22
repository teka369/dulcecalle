-- Cash session opening semantics.
-- Existing sessions already had an explicit opening_float, so preserve them as known.
ALTER TABLE "cash_sessions"
  ADD COLUMN "opening_float_known" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "opened_automatically" BOOLEAN NOT NULL DEFAULT FALSE;

-- The previous UI prefilled the opening amount with zero. For sessions still
-- open at deployment, a zero can therefore be a technical default rather than
-- a declared physical count. Keep the amount unchanged but mark its basis unknown.
-- Closed historical sessions retain their original interpretation and snapshots.
UPDATE "cash_sessions"
SET "opening_float_known" = FALSE
WHERE "closed_at" IS NULL
  AND "opening_float" = 0;
