export interface CustomKitDiscountRule {
  enabled: boolean;
  minProducts: number;
  minSubtotalPaise: number;
  amountPaise: number;
}

export function customKitOffer(rule: CustomKitDiscountRule | undefined, lines: ReadonlyArray<{
  productId: string;
  quantity: number;
  unitPricePaise: number;
}>, available = true) {
  const selected = lines.filter((line) => line.quantity > 0);
  const products = new Set(selected.map((line) => line.productId)).size;
  const subtotalPaise = selected.reduce((total, line) => total + line.unitPricePaise * line.quantity, 0);
  const productsRemaining = Math.max(0, (rule?.minProducts ?? 0) - products);
  const subtotalRemainingPaise = Math.max(0, (rule?.minSubtotalPaise ?? 0) - subtotalPaise);
  const savingsPaise = rule?.enabled && available && !productsRemaining && !subtotalRemainingPaise && rule.amountPaise < subtotalPaise
    ? rule.amountPaise : 0;
  return { products, subtotalPaise, productsRemaining, subtotalRemainingPaise, savingsPaise, totalPaise: subtotalPaise - savingsPaise };
}
