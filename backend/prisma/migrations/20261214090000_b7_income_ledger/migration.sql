-- B7: libreta de ingresos (ledger mode). Additive: a new enum, a new
-- SequenceKind value and three new tables; no existing row is touched.
-- Entries are never updated or deleted: corrections are reversal entries.
-- Self references are NO ACTION so the business wipe can drop them in one statement.
-- CreateEnum
CREATE TYPE "TaxMode" AS ENUM ('included', 'added');

-- AlterEnum
ALTER TYPE "SequenceKind" ADD VALUE IF NOT EXISTS 'income';

-- CreateTable
CREATE TABLE "tax_rates" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "mode" "TaxMode" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "income_entries" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "doc_prefix" TEXT NOT NULL,
    "date" TIMESTAMPTZ(3) NOT NULL,
    "business_date" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "method" "PayMethod" NOT NULL,
    "gross_cop" BIGINT NOT NULL,
    "tax_cop" BIGINT NOT NULL,
    "net_cop" BIGINT NOT NULL,
    "reversal_of_id" UUID,
    "corrects_id" UUID,
    "reason" TEXT,
    "request_id" UUID NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "income_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "income_entry_taxes" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "tax_rate_id" UUID,
    "name" TEXT NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "mode" "TaxMode" NOT NULL,
    "tax_cop" BIGINT NOT NULL,

    CONSTRAINT "income_entry_taxes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tax_rates_business_id_active_idx" ON "tax_rates"("business_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "income_entries_reversal_of_id_key" ON "income_entries"("reversal_of_id");

-- CreateIndex
CREATE INDEX "income_entries_business_id_business_date_idx" ON "income_entries"("business_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "income_entries_business_id_request_id_key" ON "income_entries"("business_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "income_entries_business_id_number_key" ON "income_entries"("business_id", "number");

-- CreateIndex
CREATE INDEX "income_entry_taxes_entry_id_idx" ON "income_entry_taxes"("entry_id");

-- CreateIndex
CREATE INDEX "income_entry_taxes_business_id_tax_rate_id_idx" ON "income_entry_taxes"("business_id", "tax_rate_id");

-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_entries" ADD CONSTRAINT "income_entries_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_entries" ADD CONSTRAINT "income_entries_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "income_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_entries" ADD CONSTRAINT "income_entries_corrects_id_fkey" FOREIGN KEY ("corrects_id") REFERENCES "income_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_entry_taxes" ADD CONSTRAINT "income_entry_taxes_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_entry_taxes" ADD CONSTRAINT "income_entry_taxes_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "income_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_entry_taxes" ADD CONSTRAINT "income_entry_taxes_tax_rate_id_fkey" FOREIGN KEY ("tax_rate_id") REFERENCES "tax_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

