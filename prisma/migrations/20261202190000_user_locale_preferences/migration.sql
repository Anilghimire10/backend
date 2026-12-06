-- Per-user UI language (Restaurant POS execution plan, Step 11).
-- Independent of the business country: staff can read the app in their own
-- language while the receipt still follows the country profile. Null falls
-- back to the country profile locale, then English.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "locale" TEXT;
