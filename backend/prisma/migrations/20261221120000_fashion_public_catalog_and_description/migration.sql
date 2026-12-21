-- AlterTable
ALTER TABLE "businesses"
  ADD COLUMN "public_catalog_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "public_catalog_token" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "businesses_public_catalog_token_key" ON "businesses"("public_catalog_token");

-- AlterTable
ALTER TABLE "products"
  ADD COLUMN "description" TEXT;
