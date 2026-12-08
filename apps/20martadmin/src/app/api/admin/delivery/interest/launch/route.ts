import { previewDeliveryLaunchAlerts, queueDeliveryLaunchAlerts } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const dynamic = 'force-dynamic';
const permissions = ['delivery.update', 'notifications.manage'] as const;
export const GET = adminRoute([...permissions], async ({ req }) =>
  previewDeliveryLaunchAlerts({ pincode: req.nextUrl.searchParams.get('pincode') })
);
export const POST = adminRoute([...permissions], async ({ req, admin }) =>
  queueDeliveryLaunchAlerts(admin, await req.json().catch(() => ({})))
);
