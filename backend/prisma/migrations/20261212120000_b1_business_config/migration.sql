-- B1 (sistema de gestión multinegocio): business identity + mode.
-- Purely additive: new enum, nullable columns or columns with defaults.
-- Existing businesses become mode=candy and doc_prefix='DC' through the
-- defaults, so no backfill runs and historical receipts are untouched.
CREATE TYPE "BusinessMode" AS ENUM ('candy', 'fashion', 'ledger');

ALTER TABLE "businesses"
  ADD COLUMN "mode" "BusinessMode" NOT NULL DEFAULT 'candy',
  ADD COLUMN "display_name" TEXT,
  ADD COLUMN "logo_url" TEXT,
  ADD COLUMN "logo_public_id" TEXT,
  ADD COLUMN "contact_phone" TEXT,
  ADD COLUMN "doc_prefix" TEXT NOT NULL DEFAULT 'DC',
  ADD COLUMN "modes_config" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "configured_at" TIMESTAMPTZ(3);

-- Document prefix: 1 to 4 uppercase ASCII letters (existing rows are 'DC').
ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_doc_prefix_format"
  CHECK ("doc_prefix" ~ '^[A-Z]{1,4}$');

-- The config blob is always a JSON object, never an array or scalar.
ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_modes_config_object"
  CHECK (jsonb_typeof("modes_config") = 'object');
