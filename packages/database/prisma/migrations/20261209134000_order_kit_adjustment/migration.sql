ALTER TABLE "OrderItem" ADD COLUMN "kitAdjustmentPaise" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_amounts_check";
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_amounts_check" CHECK (
  "quantity" > 0 AND "unitPricePaise" > 0 AND "totalPricePaise" >= 0
  AND "totalPricePaise"::BIGINT = "unitPricePaise"::BIGINT * "quantity" + "kitAdjustmentPaise"
);
