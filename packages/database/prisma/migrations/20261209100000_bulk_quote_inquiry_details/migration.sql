ALTER TABLE "ContactInquiry" ADD COLUMN "quoteProductId" TEXT, ADD COLUMN "quoteProductName" TEXT, ADD COLUMN "quoteProductSku" TEXT, ADD COLUMN "quoteVariantId" TEXT, ADD COLUMN "quoteQuantity" INTEGER, ADD COLUMN "quotePincode" TEXT;
CREATE INDEX "ContactInquiry_quoteProductId_createdAt_idx" ON "ContactInquiry"("quoteProductId", "createdAt");
