-- Business memberships (Restaurant POS execution plan, Step 3).
--
-- A user can now work in more than one business. Each access is a
-- BusinessMember row carrying the role and optional store for that business.
-- The User.businessId/role/storeId columns stay during the compatibility
-- period and are backfilled into memberships, so existing sign-in, role and
-- store scoping keep working unchanged.
--
-- Purely additive.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "lastActiveBusinessId" TEXT;

-- CreateTable
CREATE TABLE "BusinessMember" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'CASHIER',
    "storeId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BusinessMember_businessId_userId_key" ON "BusinessMember"("businessId", "userId");

-- CreateIndex
CREATE INDEX "BusinessMember_userId_isActive_idx" ON "BusinessMember"("userId", "isActive");

-- CreateIndex
CREATE INDEX "BusinessMember_businessId_idx" ON "BusinessMember"("businessId");

-- CreateIndex
CREATE INDEX "BusinessMember_storeId_idx" ON "BusinessMember"("storeId");

-- CreateIndex
CREATE INDEX "User_lastActiveBusinessId_idx" ON "User"("lastActiveBusinessId");

-- AddForeignKey
ALTER TABLE "BusinessMember" ADD CONSTRAINT "BusinessMember_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessMember" ADD CONSTRAINT "BusinessMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessMember" ADD CONSTRAINT "BusinessMember_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_lastActiveBusinessId_fkey" FOREIGN KEY ("lastActiveBusinessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill one membership per existing user from the legacy fields. The
-- prefixed id keeps rows recognisable and avoids needing cuid generation in
-- SQL; ids are opaque strings everywhere.
INSERT INTO "BusinessMember" ("id", "businessId", "userId", "role", "storeId", "isActive", "createdAt", "updatedAt")
SELECT 'bm_' || "id", "businessId", "id", "role", "storeId", true, "createdAt", "updatedAt"
FROM "User";

-- Existing users resume the business they already belong to.
UPDATE "User" SET "lastActiveBusinessId" = "businessId";
