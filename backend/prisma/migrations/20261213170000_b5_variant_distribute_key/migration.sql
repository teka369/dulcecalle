-- OBS-59-3: bind a stock distribution's Idempotency-Key to its payload.
-- Additive, nullable: earlier distributions keep NULL and match by the derived ids.
ALTER TABLE "product_variants" ADD COLUMN "distribute_key" UUID;
