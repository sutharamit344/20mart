import { prisma, type Prisma } from '@20mart/database';
import { z } from 'zod';
import type { AdminContext } from './auth/admin';
import { audit } from './audit';
import { sha256 } from './crypto';
import { checkServiceability } from './delivery';
import { emailAvailable } from './email/provider';
import { renderEmail } from './email/templates';
import { conflict } from './errors';
import { enabledPaymentMethods, getStoreSettings, PINCODE_REGEX } from './settings';

type Db = typeof prisma | Prisma.TransactionClient;
const BATCH = 250;
const pinInput = z.object({ pincode: z.string().trim().regex(PINCODE_REGEX, 'Enter a valid 6-digit PIN code') }).strict();
const enqueueInput = pinInput.extend({ confirmation: z.string().regex(/^[a-f0-9]{64}$/) });

function launchCopy(pincode: string) {
  const subject = `20Mart delivery is now available for PIN ${pincode}`;
  return {
    subject,
    heading: '20Mart is now delivering to your area',
    paragraphs: [
      `You asked us to let you know when delivery became available for PIN ${pincode}. You can now shop on 20Mart.`,
      'Your delivery options and any fees will be shown at checkout.',
    ],
    cta: { label: 'Shop 20Mart', href: '/shop' },
    footnote: 'This is a one-time update in response to your delivery notification request.',
  };
}

/** A launch alert reuses the saved request ID as its outbox ID, so it cannot be queued twice. */
function pending(db: Db, pincode: string) {
  return db.$queryRaw<{ id: string; email: string }[]>`
    SELECT d.id, d.email
    FROM "DeliveryInterest" d
    WHERE d.pincode = ${pincode}
      AND NOT EXISTS (SELECT 1 FROM "EmailMessage" e WHERE e.id = d.id)
    ORDER BY d."createdAt", d.id
    LIMIT ${BATCH + 1}
  `;
}

function token(pincode: string, requests: { id: string; email: string }[]) {
  return sha256(JSON.stringify([pincode, requests.map((request) => request.id)]));
}

async function blocker(pincode: string) {
  const settings = await getStoreSettings();
  if (settings.prelaunchMode) return 'Turn off pre-launch before announcing delivery.';
  if (!settings.deliveryEnabled || !enabledPaymentMethods(settings).length) return 'Ordering and at least one payment method must be enabled.';
  const area = await checkServiceability(pincode);
  if (!area.serviceable) return 'Delivery is not available for this PIN yet.';
  if (!emailAvailable()) return 'Configure the email provider before queuing alerts.';
  return null;
}

export async function previewDeliveryLaunchAlerts(raw: unknown, db: Db = prisma) {
  const { pincode } = pinInput.parse(raw);
  const [requests, blocked] = await Promise.all([pending(db, pincode), blocker(pincode)]);
  const batch = requests.slice(0, BATCH);
  return { pincode, count: batch.length, hasMore: requests.length > BATCH, blocked, confirmation: token(pincode, batch), copy: launchCopy(pincode) };
}

/** Explicit admin action. Preview must still match; actual delivery is handled by the email outbox job. */
export async function queueDeliveryLaunchAlerts(actor: AdminContext, raw: unknown, db: Db = prisma) {
  const { pincode, confirmation } = enqueueInput.parse(raw);
  const blocked = await blocker(pincode);
  if (blocked) throw conflict(blocked);
  const queue = async (tx: Prisma.TransactionClient) => {
    const all = await pending(tx, pincode);
    const requests = all.slice(0, BATCH);
    if (!requests.length || token(pincode, requests) !== confirmation) throw conflict('The recipient list changed. Preview this PIN again before queuing.');
    const copy = launchCopy(pincode);
    const html = renderEmail(copy);
    const result = await tx.emailMessage.createMany({
      data: requests.map(({ id, email }) => ({ id, toEmail: email, type: 'CAMPAIGN_ANNOUNCEMENT', subject: copy.subject, html, status: 'QUEUED' })),
      skipDuplicates: true,
    });
    if (result.count !== requests.length) throw conflict('Another admin updated this batch. Preview the remaining requests again.');
    await audit(tx, actor, { action: 'Queued delivery launch alerts', category: 'DELIVERY', entityType: 'DeliveryInterest', entityId: pincode, details: `Queued ${result.count} alerts for PIN ${pincode}` });
    return { pincode, queued: result.count, hasMore: all.length > BATCH };
  };
  return '$transaction' in db ? db.$transaction(queue) : queue(db);
}
