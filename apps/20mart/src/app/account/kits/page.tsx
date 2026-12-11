import { AccountLayout } from '../../../components/AccountLayout';
import { MyKits } from '../../../components/MyKits';
import { getCustomKitDiscount } from '@20mart/server/admin-settings';

export default async function MyKitsPage({ searchParams }: { searchParams: Promise<{ build?: string }> }) {
  const [params, offer] = await Promise.all([searchParams, getCustomKitDiscount()]);
  return <AccountLayout title="My Kits" activeKey="kits" subtitle="Build and save private kits to use again.">
    <MyKits startBuilder={params.build === '1'} offer={offer} />
  </AccountLayout>;
}
