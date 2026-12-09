ALTER TABLE "Product" ADD COLUMN "bulkPriceTiers" JSONB NOT NULL DEFAULT '[]'::jsonb, ADD COLUMN "bulkQuoteFromQty" INTEGER;
