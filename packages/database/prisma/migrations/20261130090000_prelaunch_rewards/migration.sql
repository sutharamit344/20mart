-- Pre-launch Phase 2: launch-reward coupons. Additive only; no reward is activated by this migration.

-- AlterTable
ALTER TABLE "PrelaunchReward" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "orderId" TEXT,
ADD COLUMN     "redeemedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PrelaunchRewardEvent" (
    "id" TEXT NOT NULL,
    "rewardId" TEXT NOT NULL,
    "fromStatus" "PrelaunchRewardStatus",
    "toStatus" "PrelaunchRewardStatus" NOT NULL,
    "actorType" TEXT NOT NULL,
    "adminId" TEXT,
    "orderId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrelaunchRewardEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrelaunchRewardSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "discountPaise" INTEGER NOT NULL DEFAULT 5000,
    "minOrderPaise" INTEGER NOT NULL DEFAULT 9900,
    "validityDays" INTEGER NOT NULL DEFAULT 30,
    "eligiblePincodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requireEligibleAreaForActivation" BOOLEAN NOT NULL DEFAULT true,
    "firstOrderOnly" BOOLEAN NOT NULL DEFAULT true,
    "maxBulkActivation" INTEGER NOT NULL DEFAULT 500,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrelaunchRewardSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PrelaunchRewardEvent_rewardId_createdAt_idx" ON "PrelaunchRewardEvent"("rewardId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PrelaunchReward_couponId_key" ON "PrelaunchReward"("couponId");

-- CreateIndex
CREATE INDEX "PrelaunchReward_orderId_idx" ON "PrelaunchReward"("orderId");

-- CreateIndex
CREATE INDEX "PrelaunchReward_expiresAt_idx" ON "PrelaunchReward"("expiresAt");

-- AddForeignKey
ALTER TABLE "PrelaunchReward" ADD CONSTRAINT "PrelaunchReward_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrelaunchRewardEvent" ADD CONSTRAINT "PrelaunchRewardEvent_rewardId_fkey" FOREIGN KEY ("rewardId") REFERENCES "PrelaunchReward"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Integrity checks
ALTER TABLE "PrelaunchRewardSettings" ADD CONSTRAINT "PrelaunchRewardSettings_values_check"
  CHECK ("id" = 'default' AND "discountPaise" > 0 AND "minOrderPaise" >= 0 AND "validityDays" BETWEEN 1 AND 365 AND "maxBulkActivation" BETWEEN 1 AND 5000);
-- A reserved reward never has a coupon; activated, redeemed and expired rewards always do.
ALTER TABLE "PrelaunchReward" ADD CONSTRAINT "PrelaunchReward_coupon_check"
  CHECK (("status" = 'RESERVED' AND "couponId" IS NULL)
      OR "status" = 'CANCELLED'
      OR ("status" IN ('ACTIVATED', 'REDEEMED', 'EXPIRED') AND "couponId" IS NOT NULL));

