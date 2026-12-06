-- Restaurant capabilities and country identity (Restaurant POS execution
-- plan, Step 4).
--
-- Adds the restaurant vertical, per-business feature switches, Nepal/Japan
-- country identity, branch-level overrides for currency/timezone/tax/receipt
-- settings, and the sale-time snapshot fields that keep old sales stable.
--
-- Purely additive. Existing businesses keep country = NULL until set.

-- AlterEnum
ALTER TYPE "BusinessType" ADD VALUE 'RESTAURANT';

-- CreateEnum
CREATE TYPE "CountryCode" AS ENUM ('NP', 'JP');

-- CreateEnum
CREATE TYPE "BusinessCapabilityKey" AS ENUM ('DIGITAL_MENU', 'TABLE_SERVICE', 'KITCHEN_DISPLAY', 'RECIPE_STOCK', 'SPLIT_BILLS');

-- AlterTable
ALTER TABLE "Business"
  ADD COLUMN "country" "CountryCode",
  ADD COLUMN "receiptHeader" TEXT,
  ADD COLUMN "receiptFooter" TEXT;

-- AlterTable
ALTER TABLE "Store"
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "timezone" TEXT,
  ADD COLUMN "taxEnabled" BOOLEAN,
  ADD COLUMN "taxInclusive" BOOLEAN,
  ADD COLUMN "receiptHeader" TEXT,
  ADD COLUMN "receiptFooter" TEXT,
  ADD COLUMN "receiptShowTaxId" BOOLEAN;

-- AlterTable
ALTER TABLE "Sale"
  ADD COLUMN "country" "CountryCode",
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "taxEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "taxConfig" JSONB;

-- CreateTable
CREATE TABLE "BusinessCapability" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "key" "BusinessCapabilityKey" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessCapability_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BusinessCapability_businessId_key_key" ON "BusinessCapability"("businessId", "key");

-- CreateIndex
CREATE INDEX "BusinessCapability_businessId_idx" ON "BusinessCapability"("businessId");

-- AddForeignKey
ALTER TABLE "BusinessCapability" ADD CONSTRAINT "BusinessCapability_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
