-- B4: product variants (size/color with own stock). Additive only: no existing
-- row changes; existing products have no variants and keep products.stock.

CREATE TABLE "product_variants" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "size" TEXT,
    "color" TEXT,
    "sku" TEXT,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "request_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_variants_stock_nonneg" CHECK ("stock" >= 0),
    CONSTRAINT "product_variants_has_axis" CHECK ("size" IS NOT NULL OR "color" IS NOT NULL)
);

CREATE UNIQUE INDEX "product_variants_business_id_request_id_key" ON "product_variants"("business_id", "request_id");
CREATE INDEX "product_variants_business_id_product_id_idx" ON "product_variants"("business_id", "product_id");
-- One active variant per size/color combination (case-insensitive).
CREATE UNIQUE INDEX "product_variants_active_combo_key" ON "product_variants"("product_id", lower(coalesce("size", '')), lower(coalesce("color", ''))) WHERE "archived_at" IS NULL;

ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sale_lines" ADD COLUMN "variant_id" UUID;
ALTER TABLE "sale_return_lines" ADD COLUMN "variant_id" UUID;
ALTER TABLE "stock_moves" ADD COLUMN "variant_id" UUID;

ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_return_lines" ADD CONSTRAINT "sale_return_lines_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
