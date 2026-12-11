ALTER TABLE "MerchKit" ADD COLUMN "sellingPricePaise" INTEGER;
ALTER TABLE "MerchKit" ADD CONSTRAINT "MerchKit_sellingPricePaise_check" CHECK ("sellingPricePaise" IS NULL OR ("kind" = 'READY_MADE' AND "sellingPricePaise" BETWEEN 1 AND 100000000));
