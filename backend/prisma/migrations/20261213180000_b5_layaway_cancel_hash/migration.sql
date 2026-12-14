-- BUG-60-2: idempotency hash of the whole cancel body (additive, nullable; legacy rows keep NULL).
ALTER TABLE "layaways" ADD COLUMN "cancel_payload_hash" TEXT;
