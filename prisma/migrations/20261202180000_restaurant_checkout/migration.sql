-- Restaurant checkout and split bills (Restaurant POS execution plan, Step 9).
-- A completed Sale can settle one dining check. Restaurant charges are
-- post-tax, non-taxable additions; a check may be paid by several item-split
-- sales, so each paid line records the sale that settled it.

-- AlterTable
ALTER TABLE "Sale"
    ADD COLUMN "serviceCharge" DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN "packagingFee" DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN "tip" DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN "diningSessionId" TEXT;

-- AlterTable
ALTER TABLE "DiningOrderItem"
    ADD COLUMN "saleId" TEXT,
    ADD COLUMN "paidAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Sale_diningSessionId_idx" ON "Sale"("diningSessionId");

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_diningSessionId_fkey" FOREIGN KEY ("diningSessionId") REFERENCES "DiningSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiningOrderItem" ADD CONSTRAINT "DiningOrderItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
