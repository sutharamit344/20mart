-- Pre-launch shopping-interest registrations (Phase 1). Separate from orders; additive only.
-- prelaunchMode defaults to false, so existing behaviour is unchanged until an admin enables it.

-- CreateEnum
CREATE TYPE "PrelaunchRegistrationStatus" AS ENUM ('SUBMITTED', 'CONTACTED', 'CONVERTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PrelaunchRewardStatus" AS ENUM ('RESERVED', 'ACTIVATED', 'REDEEMED', 'CANCELLED', 'EXPIRED');

-- AlterTable
ALTER TABLE "StoreSettings" ADD COLUMN     "prelaunchMode" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PrelaunchRegistration" (
    "id" TEXT NOT NULL,
    "phoneNumber" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "pincode" TEXT NOT NULL,
    "locality" TEXT NOT NULL,
    "userId" TEXT,
    "status" "PrelaunchRegistrationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "itemCount" INTEGER NOT NULL,
    "totalQuantity" INTEGER NOT NULL,
    "cartValuePaise" INTEGER NOT NULL,
    "submitCount" INTEGER NOT NULL DEFAULT 1,
    "firstSubmittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSubmittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL DEFAULT 'web',
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "referrerHost" TEXT,
    "landingPath" TEXT,
    "campaignId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrelaunchRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrelaunchRegistrationItem" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "productName" TEXT NOT NULL,
    "productSku" TEXT NOT NULL,
    "variantName" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPricePaise" INTEGER NOT NULL,
    "mrpPaise" INTEGER NOT NULL,
    "lineTotalPaise" INTEGER NOT NULL,
    "addedPricePaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrelaunchRegistrationItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrelaunchReward" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "phoneNumber" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL DEFAULT 5000,
    "status" "PrelaunchRewardStatus" NOT NULL DEFAULT 'RESERVED',
    "termsVersion" TEXT NOT NULL,
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),
    "activatedById" TEXT,
    "couponId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrelaunchReward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PrelaunchRegistration_phoneNumber_key" ON "PrelaunchRegistration"("phoneNumber");

-- CreateIndex
CREATE INDEX "PrelaunchRegistration_pincode_idx" ON "PrelaunchRegistration"("pincode");

-- CreateIndex
CREATE INDEX "PrelaunchRegistration_status_idx" ON "PrelaunchRegistration"("status");

-- CreateIndex
CREATE INDEX "PrelaunchRegistration_lastSubmittedAt_idx" ON "PrelaunchRegistration"("lastSubmittedAt");

-- CreateIndex
CREATE INDEX "PrelaunchRegistration_userId_idx" ON "PrelaunchRegistration"("userId");

-- CreateIndex
CREATE INDEX "PrelaunchRegistrationItem_registrationId_idx" ON "PrelaunchRegistrationItem"("registrationId");

-- CreateIndex
CREATE INDEX "PrelaunchRegistrationItem_productId_idx" ON "PrelaunchRegistrationItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "PrelaunchReward_registrationId_key" ON "PrelaunchReward"("registrationId");

-- CreateIndex
CREATE UNIQUE INDEX "PrelaunchReward_phoneNumber_key" ON "PrelaunchReward"("phoneNumber");

-- CreateIndex
CREATE INDEX "PrelaunchReward_status_idx" ON "PrelaunchReward"("status");

-- AddForeignKey
ALTER TABLE "PrelaunchRegistration" ADD CONSTRAINT "PrelaunchRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrelaunchRegistration" ADD CONSTRAINT "PrelaunchRegistration_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrelaunchRegistrationItem" ADD CONSTRAINT "PrelaunchRegistrationItem_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "PrelaunchRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrelaunchReward" ADD CONSTRAINT "PrelaunchReward_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "PrelaunchRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity checks
ALTER TABLE "PrelaunchRegistration" ADD CONSTRAINT "PrelaunchRegistration_pincode_check" CHECK ("pincode" ~ '^[1-9][0-9]{5}$');
ALTER TABLE "PrelaunchRegistration" ADD CONSTRAINT "PrelaunchRegistration_totals_check" CHECK ("itemCount" > 0 AND "totalQuantity" > 0 AND "cartValuePaise" >= 0 AND "submitCount" > 0);
ALTER TABLE "PrelaunchRegistrationItem" ADD CONSTRAINT "PrelaunchRegistrationItem_values_check" CHECK ("quantity" > 0 AND "unitPricePaise" >= 0 AND "mrpPaise" >= 0 AND "lineTotalPaise" >= 0 AND "addedPricePaise" >= 0);
ALTER TABLE "PrelaunchReward" ADD CONSTRAINT "PrelaunchReward_amount_check" CHECK ("amountPaise" > 0);
