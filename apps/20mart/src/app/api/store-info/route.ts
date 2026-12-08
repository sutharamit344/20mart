import { NextResponse } from 'next/server';
import { enabledPaymentMethods, getRewardSettings, getStoreSettings } from '@20mart/server';

export const dynamic = 'force-dynamic';

/** Public, non-sensitive delivery terms shown in the cart before sign-in. */
export async function GET() {
  const s = await getStoreSettings();
  const reward = s.prelaunchMode ? await getRewardSettings() : null;
  return NextResponse.json(
    {
      deliveryEnabled: s.deliveryEnabled,
      deliveryFeePaise: s.deliveryFeePaise,
      freeDeliveryThresholdPaise: s.freeDeliveryThresholdPaise,
      minOrderPaise: s.minOrderPaise,
      maxQtyPerLine: s.maxQtyPerLine,
      prelaunchMode: s.prelaunchMode,
      paymentMethods: enabledPaymentMethods(s),
      launchReward: reward ? { discountPaise: reward.discountPaise, minOrderPaise: reward.minOrderPaise } : null,
    },
    { headers: { 'cache-control': 'public, max-age=60' } }
  );
}
