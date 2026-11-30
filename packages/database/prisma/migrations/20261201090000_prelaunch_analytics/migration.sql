-- Pre-launch Phase 3: demand analytics. Additive only.
-- New event value is server-recorded only; new columns are nullable; spend is admin-entered marketing cost (never revenue).

-- AlterEnum
ALTER TYPE "AnalyticsEventName" ADD VALUE 'PRELAUNCH_STARTED';

-- AlterTable
ALTER TABLE "PrelaunchRegistration" ADD COLUMN     "utmContent" TEXT;

-- AlterTable
ALTER TABLE "PrelaunchSubmission" ADD COLUMN     "cartId" TEXT;

-- CreateTable
CREATE TABLE "MarketingSpend" (
    "id" TEXT NOT NULL,
    "utmSource" TEXT NOT NULL,
    "utmCampaign" TEXT,
    "amountPaise" INTEGER NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingSpend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingSpend_utmSource_utmCampaign_idx" ON "MarketingSpend"("utmSource", "utmCampaign");

-- CreateIndex
CREATE INDEX "MarketingSpend_startDate_endDate_idx" ON "MarketingSpend"("startDate", "endDate");


-- Integrity checks
ALTER TABLE "MarketingSpend" ADD CONSTRAINT "MarketingSpend_values_check" CHECK ("amountPaise" > 0 AND "endDate" >= "startDate" AND "utmSource" <> '');
