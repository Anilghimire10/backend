-- Printers (Restaurant POS): shared per-store configuration for the customer
-- receipt printer and the kitchen (KOT) / bar (BOT) ticket printers. The app
-- connects to a LAN printer directly; the API only stores the setup.
--
-- A kitchen station points at the printer its tickets fire to, so routing a
-- product category to the Bar station automatically prints a BOT.

-- CreateEnum
CREATE TYPE "PrinterRole" AS ENUM ('RECEIPT', 'KOT', 'BOT', 'LABEL');

-- CreateEnum
CREATE TYPE "PrinterConnection" AS ENUM ('NETWORK', 'BLUETOOTH', 'USB');

-- CreateTable
CREATE TABLE "Printer" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "PrinterRole" NOT NULL DEFAULT 'RECEIPT',
    "connection" "PrinterConnection" NOT NULL DEFAULT 'NETWORK',
    "host" TEXT,
    "port" INTEGER DEFAULT 9100,
    "protocol" TEXT NOT NULL DEFAULT 'ESC_POS',
    "paperWidth" INTEGER NOT NULL DEFAULT 80,
    "copies" INTEGER NOT NULL DEFAULT 1,
    "autoPrint" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Printer_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "KitchenStation" ADD COLUMN "printerId" TEXT;

-- CreateIndex
CREATE INDEX "Printer_businessId_idx" ON "Printer"("businessId");

-- CreateIndex
CREATE INDEX "Printer_storeId_idx" ON "Printer"("storeId");

-- CreateIndex
CREATE INDEX "KitchenStation_printerId_idx" ON "KitchenStation"("printerId");

-- AddForeignKey
ALTER TABLE "Printer" ADD CONSTRAINT "Printer_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Printer" ADD CONSTRAINT "Printer_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitchenStation" ADD CONSTRAINT "KitchenStation_printerId_fkey" FOREIGN KEY ("printerId") REFERENCES "Printer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
