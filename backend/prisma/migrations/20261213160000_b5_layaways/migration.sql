-- B5: apartados (layaways), fashion only. Additive: new enums/values and new
-- tables; no existing row is updated. Reserved stock is COMPUTED from the lines
-- of active (activo/listo) apartados; products/variants stock moves only at Entregar.
-- CreateEnum
CREATE TYPE "LayawayStatus" AS ENUM ('activo', 'listo', 'entregado', 'cancelado');

-- CreateEnum
CREATE TYPE "LayawayPaymentKind" AS ENUM ('deposit', 'payment', 'refund');

-- CreateEnum
CREATE TYPE "LayawayEventKind" AS ENUM ('creado', 'abono', 'listo', 'entregado', 'cancelado');

-- AlterEnum (additive; the new values are not used in this migration)
ALTER TYPE "CashMoveKind" ADD VALUE IF NOT EXISTS 'apartado';
ALTER TYPE "CashMoveKind" ADD VALUE IF NOT EXISTS 'apartado_reembolso';

-- AlterEnum
ALTER TYPE "SequenceKind" ADD VALUE IF NOT EXISTS 'layaway';

-- CreateTable
CREATE TABLE "layaways" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "doc_prefix" TEXT NOT NULL,
    "customer_id" UUID,
    "customer_name" TEXT NOT NULL,
    "phone" TEXT,
    "status" "LayawayStatus" NOT NULL DEFAULT 'activo',
    "created_business_date" DATE NOT NULL,
    "due_date" DATE,
    "total" BIGINT NOT NULL,
    "note" TEXT,
    "request_id" UUID NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "sale_id" UUID,
    "deliver_request_id" UUID,
    "cancel_request_id" UUID,
    "retained_amount" BIGINT,
    "retain_reason" TEXT,
    "ready_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "canceled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "layaways_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layaway_lines" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "layaway_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "product_name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unit_price" BIGINT NOT NULL,
    "line_total" BIGINT NOT NULL,

    CONSTRAINT "layaway_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layaway_payments" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "layaway_id" UUID NOT NULL,
    "kind" "LayawayPaymentKind" NOT NULL,
    "amount" BIGINT NOT NULL,
    "method" "PayMethod",
    "business_date" DATE NOT NULL,
    "request_id" UUID NOT NULL,
    "cash_move_id" UUID,
    "paid_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "layaway_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layaway_events" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "layaway_id" UUID NOT NULL,
    "kind" "LayawayEventKind" NOT NULL,
    "amount" BIGINT,
    "note" TEXT,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "layaway_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "layaways_sale_id_key" ON "layaways"("sale_id");

-- CreateIndex
CREATE INDEX "layaways_business_id_status_idx" ON "layaways"("business_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "layaways_business_id_request_id_key" ON "layaways"("business_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "layaways_business_id_number_key" ON "layaways"("business_id", "number");

-- CreateIndex
CREATE INDEX "layaway_lines_layaway_id_idx" ON "layaway_lines"("layaway_id");

-- CreateIndex
CREATE INDEX "layaway_lines_business_id_product_id_idx" ON "layaway_lines"("business_id", "product_id");

-- CreateIndex
CREATE INDEX "layaway_payments_layaway_id_idx" ON "layaway_payments"("layaway_id");

-- CreateIndex
CREATE INDEX "layaway_payments_business_id_business_date_idx" ON "layaway_payments"("business_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "layaway_payments_business_id_request_id_key" ON "layaway_payments"("business_id", "request_id");

-- CreateIndex
CREATE INDEX "layaway_events_layaway_id_idx" ON "layaway_events"("layaway_id");

-- AddForeignKey
ALTER TABLE "layaways" ADD CONSTRAINT "layaways_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaways" ADD CONSTRAINT "layaways_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaways" ADD CONSTRAINT "layaways_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_lines" ADD CONSTRAINT "layaway_lines_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_lines" ADD CONSTRAINT "layaway_lines_layaway_id_fkey" FOREIGN KEY ("layaway_id") REFERENCES "layaways"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_lines" ADD CONSTRAINT "layaway_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_lines" ADD CONSTRAINT "layaway_lines_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_payments" ADD CONSTRAINT "layaway_payments_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_payments" ADD CONSTRAINT "layaway_payments_layaway_id_fkey" FOREIGN KEY ("layaway_id") REFERENCES "layaways"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_events" ADD CONSTRAINT "layaway_events_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "layaway_events" ADD CONSTRAINT "layaway_events_layaway_id_fkey" FOREIGN KEY ("layaway_id") REFERENCES "layaways"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Money is integer COP; amounts and quantities stay sane.
ALTER TABLE "layaways" ADD CONSTRAINT "layaways_total_positive" CHECK ("total" > 0);
ALTER TABLE "layaways" ADD CONSTRAINT "layaways_retained_range" CHECK ("retained_amount" IS NULL OR "retained_amount" >= 0);
ALTER TABLE "layaway_lines" ADD CONSTRAINT "layaway_lines_qty_positive" CHECK ("qty" > 0);
ALTER TABLE "layaway_lines" ADD CONSTRAINT "layaway_lines_money_nonneg" CHECK ("unit_price" >= 0 AND "line_total" >= 0);
-- Deposit/abono: > 0 with a method. Refund: >= 0 (an explicit 0 is recorded too).
ALTER TABLE "layaway_payments" ADD CONSTRAINT "layaway_payments_amount_rule" CHECK (
  ("kind" IN ('deposit', 'payment') AND "amount" > 0 AND "method" IS NOT NULL)
  OR ("kind" = 'refund' AND "amount" >= 0 AND ("amount" = 0 OR "method" IS NOT NULL))
);
