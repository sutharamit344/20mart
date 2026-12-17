'use client';

import { useEffect, useState } from 'react';
import { distinctLaunchProducts, formatPaise, PRELAUNCH_REWARD_MIN_PRODUCTS } from '@20mart/shared';
import { storeApi } from '../lib/store';

type RewardTerms = { discountPaise: number; minOrderPaise: number };

export function LaunchRewardProgress({ lines, valid }: { lines: readonly { productId: string }[]; valid: boolean }) {
  const [terms, setTerms] = useState<RewardTerms | null>(null);
  useEffect(() => {
    let active = true;
    storeApi<{ launchReward: RewardTerms | null }>('/api/store-info')
      .then((data) => { if (active) setTerms(data.launchReward); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const count = distinctLaunchProducts(lines);
  const remaining = Math.max(0, PRELAUNCH_REWARD_MIN_PRODUCTS - count);
  return (
    <div role="status" className="space-y-0.5 text-xs leading-snug text-ink-700">
      <p className="font-semibold">{Math.min(count, PRELAUNCH_REWARD_MIN_PRODUCTS)} of {PRELAUNCH_REWARD_MIN_PRODUCTS} different products added</p>
      <p>
        {remaining
          ? `Add ${remaining} more different ${remaining === 1 ? 'product' : 'products'} to qualify for the launch coupon.`
          : valid ? 'Your list meets the product requirement for the launch coupon.' : 'Review your cart items before saving your list.'}
        {' '}You can save your list with just one product.
      </p>
      {terms && <p>{formatPaise(terms.discountPaise)} off your first order{terms.minOrderPaise > 0 ? ` of ${formatPaise(terms.minOrderPaise)} or more` : ''} after launch.</p>}
    </div>
  );
}
