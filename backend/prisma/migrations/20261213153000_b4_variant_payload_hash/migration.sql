-- B4 follow-up: bind a variant's Idempotency-Key to its create payload.
-- Additive, nullable: existing rows keep NULL (treated as legacy, no check).
ALTER TABLE "product_variants" ADD COLUMN "payload_hash" TEXT;
