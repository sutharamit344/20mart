export const PRELAUNCH_REWARD_MIN_PRODUCTS = 3;

export function distinctLaunchProducts(lines: readonly { productId: string }[]) {
  return new Set(lines.map((line) => line.productId)).size;
}
