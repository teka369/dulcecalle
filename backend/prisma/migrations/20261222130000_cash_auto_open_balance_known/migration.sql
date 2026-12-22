-- Cash session opening semantics.
-- Existing sessions already had an explicit opening_float, so preserve them as known.
ALTER TABLE "cash_sessions"
  ADD COLUMN "opening_float_known" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "opened_automatically" BOOLEAN NOT NULL DEFAULT FALSE;
