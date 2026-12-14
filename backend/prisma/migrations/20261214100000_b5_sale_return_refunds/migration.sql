-- BUG-61-1: per-method refund breakdown of a sale return (additive; legacy returns keep sale_returns.method).
-- CreateTable
CREATE TABLE "sale_return_refunds" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "sale_return_id" UUID NOT NULL,
    "method" "PayMethod" NOT NULL,
    "amount" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_return_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sale_return_refunds_business_id_idx" ON "sale_return_refunds"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_refunds_sale_return_id_method_key" ON "sale_return_refunds"("sale_return_id", "method");

-- AddForeignKey
ALTER TABLE "sale_return_refunds" ADD CONSTRAINT "sale_return_refunds_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_refunds" ADD CONSTRAINT "sale_return_refunds_sale_return_id_fkey" FOREIGN KEY ("sale_return_id") REFERENCES "sale_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

