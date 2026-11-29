import { prisma, Prisma } from '@20mart/database';
import { z } from 'zod';
import { evaluateCart, findCartId, type CartOwner } from './cart';
import { AppError, notFound } from './errors';
import { getStoreSettings, PINCODE_REGEX } from './settings';
import { verifyFirebasePhoneToken, type VerifiedPhoneIdentity } from './auth/phone';
import type { CurrentCustomer } from './auth/customer';

/**
 * Pre-launch shopping-interest registrations (Phase 1).
 *
 * While StoreSettings.prelaunchMode is on, a customer's cart can be saved as a shopping list with a
 * verified mobile number. This is NOT an order: no stock is reserved, no payment or delivery is
 * created, no order message is sent, and analytics never reads these tables. Each verified number
 * has exactly one registration (resubmitting replaces the list) and at most one ₹50 reward, which
 * stays RESERVED until a later phase activates it.
 */

export const PRELAUNCH_REWARD_PAISE = 5000;
export const PRELAUNCH_REWARD_TERMS = 'launch-2026-v1';
/** Indian mobile numbers only (E.164). */
const INDIAN_MOBILE = /^\+91[6-9]\d{9}$/;

// Strip control and zero-width characters, collapse whitespace.
const clean = (s: string) =>
  s
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
const slugish = (max: number) =>
  z
    .string()
    .max(500)
    .transform((v) => v.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, max) || undefined)
    .optional();

export const prelaunchRegisterInput = z.object({
  fullName: z
    .string()
    .max(200)
    .transform(clean)
    .pipe(
      z
        .string()
        .min(2, 'Enter your full name')
        .max(80, 'Name is too long')
        .regex(/^[\p{L}][\p{L}\p{M} .'-]*$/u, 'Use letters only')
    ),
  pincode: z.string().trim().regex(PINCODE_REGEX, 'Enter a valid 6-digit PIN code'),
  locality: z
    .string()
    .max(300)
    .transform(clean)
    .pipe(z.string().min(2, 'Enter your area or locality').max(100, 'Area is too long').regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'()/&#-]*$/u, 'Remove special characters')),
  /** Firebase ID token from a fresh OTP verification (not needed when signed in with a mobile number). */
  idToken: z.string().max(4096).optional(),
  /** Cart value the customer saw; a mismatch means prices changed and must be reviewed. */
  expectedSubtotalPaise: z.number().int().min(0).max(100_000_000),
  attribution: z
    .object({
      utmSource: slugish(64),
      utmMedium: slugish(64),
      utmCampaign: slugish(64),
      campaignSlug: slugish(80),
      landingPath: z
        .string()
        .max(500)
        .transform((v) => (v.startsWith('/') ? v.replace(/[^\x21-\x7e]/g, '').slice(0, 200) : undefined))
        .optional(),
      referrerHost: z
        .string()
        .max(500)
        .transform((v) => v.toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 255) || undefined)
        .optional(),
    })
    .optional(),
});
export type PrelaunchRegisterInput = z.input<typeof prelaunchRegisterInput>;

export const maskPhone = (e164: string) => `${e164.slice(0, 3)} ••••• ${e164.slice(-5)}`;

export interface PrelaunchDeps {
  verifyPhone: (idToken: string) => Promise<VerifiedPhoneIdentity>;
}
const defaultDeps: PrelaunchDeps = { verifyPhone: (t) => verifyFirebasePhoneToken(t) };

async function resolvePhone(customer: Pick<CurrentCustomer, 'phoneNumber'> | null, idToken: string | undefined, deps: PrelaunchDeps) {
  // A signed-in account's phoneNumber is only ever set by a verified Firebase OTP (sign-in or link).
  let phone = customer?.phoneNumber ?? null;
  if (!phone) {
    if (!idToken) throw new AppError(401, 'PHONE_NOT_VERIFIED', 'Please verify your mobile number with an OTP');
    phone = (await deps.verifyPhone(idToken)).phoneNumber;
  }
  if (!INDIAN_MOBILE.test(phone)) throw new AppError(400, 'PHONE_NOT_SUPPORTED', 'Please use an Indian mobile number (+91)');
  return phone;
}

export async function registerPrelaunch(
  owner: CartOwner | null,
  customer: Pick<CurrentCustomer, 'id' | 'phoneNumber'> | null,
  raw: unknown,
  deps: PrelaunchDeps = defaultDeps
) {
  const input = prelaunchRegisterInput.parse(raw);
  const settings = await getStoreSettings();
  if (!settings.prelaunchMode) throw new AppError(409, 'PRELAUNCH_CLOSED', 'Pre-launch registration is closed');

  const phoneNumber = await resolvePhone(customer, input.idToken, deps);

  const cartId = owner ? await findCartId(owner) : null;
  const evaluation = cartId ? await evaluateCart(cartId) : null;
  const lines = evaluation?.lines ?? [];
  if (!lines.length) throw new AppError(400, 'CART_EMPTY', 'Add a few products to your cart first');
  const issues = lines.filter((l) => l.state !== 'ok');
  if (issues.length) {
    throw new AppError(409, 'CART_HAS_ISSUES', 'Some items in your cart need attention', { lines: issues.map((l) => ({ id: l.id, name: l.name, message: l.message })) });
  }
  const cartValuePaise = lines.reduce((a, l) => a + l.lineTotalPaise, 0);
  if (cartValuePaise !== input.expectedSubtotalPaise) {
    throw new AppError(409, 'PRICE_CHANGED', 'Some prices changed. Please review your list.', { cartValuePaise });
  }

  const a = input.attribution ?? {};
  const campaignId = a.campaignSlug ? ((await prisma.campaign.findUnique({ where: { slug: a.campaignSlug }, select: { id: true } }))?.id ?? null) : null;
  const now = new Date();
  const items = lines.map((l) => ({
    productId: l.productId,
    variantId: l.variantId,
    productName: l.name,
    productSku: l.sku,
    variantName: l.variantName,
    quantity: l.quantity,
    unitPricePaise: l.unitPricePaise,
    mrpPaise: l.mrpPaise,
    lineTotalPaise: l.lineTotalPaise,
    addedPricePaise: l.addedPricePaise,
  }));
  const summary = {
    fullName: input.fullName,
    pincode: input.pincode,
    locality: input.locality,
    itemCount: lines.length,
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    cartValuePaise,
    lastSubmittedAt: now,
    ...(customer ? { userId: customer.id } : {}),
  };

  const result = await prisma.$transaction(async (tx) => {
    // Serialise submissions for one number: one registration and one reward, even under double submits.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'prelaunch:' + phoneNumber}))`;
    const existing = await tx.prelaunchRegistration.findUnique({ where: { phoneNumber }, select: { id: true } });
    const reg = existing
      ? await tx.prelaunchRegistration.update({ where: { id: existing.id }, data: { ...summary, submitCount: { increment: 1 } } })
      : await tx.prelaunchRegistration.create({
          data: {
            ...summary,
            phoneNumber,
            firstSubmittedAt: now,
            utmSource: a.utmSource ?? null,
            utmMedium: a.utmMedium ?? null,
            utmCampaign: a.utmCampaign ?? null,
            landingPath: a.landingPath ?? null,
            referrerHost: a.referrerHost ?? null,
            campaignId,
          },
        });
    await tx.prelaunchRegistrationItem.deleteMany({ where: { registrationId: reg.id } });
    await tx.prelaunchRegistrationItem.createMany({ data: items.map((i) => ({ ...i, registrationId: reg.id })) });
    await tx.prelaunchReward.createMany({
      data: [{ registrationId: reg.id, phoneNumber, amountPaise: PRELAUNCH_REWARD_PAISE, termsVersion: PRELAUNCH_REWARD_TERMS }],
      skipDuplicates: true,
    });
    const reward = await tx.prelaunchReward.findUniqueOrThrow({ where: { phoneNumber }, select: { amountPaise: true, status: true } });
    return { reg, reward, isUpdate: !!existing };
  });

  return {
    registrationId: result.reg.id,
    isUpdate: result.isUpdate,
    phone: maskPhone(phoneNumber),
    itemCount: result.reg.itemCount,
    totalQuantity: result.reg.totalQuantity,
    cartValuePaise: result.reg.cartValuePaise,
    reward: result.reward,
  };
}

/* ─────────────────────────────── Admin (read-only) ─────────────────────────────── */

export const prelaunchListQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  q: z.string().trim().max(80).optional().transform((v) => v || undefined),
  pincode: z.string().trim().regex(PINCODE_REGEX).optional().catch(undefined),
  status: z.enum(['SUBMITTED', 'CONTACTED', 'CONVERTED', 'CANCELLED']).optional().catch(undefined),
});

export async function listPrelaunchAdmin(raw: unknown) {
  const q = prelaunchListQuery.parse(raw ?? {});
  const pageSize = 25;
  const and: Prisma.PrelaunchRegistrationWhereInput[] = [];
  if (q.q) {
    const digits = q.q.replace(/\D/g, '');
    and.push({
      OR: [
        { fullName: { contains: q.q, mode: 'insensitive' } },
        { locality: { contains: q.q, mode: 'insensitive' } },
        ...(digits.length >= 4 ? [{ phoneNumber: { contains: digits.slice(-10) } }] : []),
      ],
    });
  }
  if (q.pincode) and.push({ pincode: q.pincode });
  if (q.status) and.push({ status: q.status });
  const where: Prisma.PrelaunchRegistrationWhereInput = and.length ? { AND: and } : {};
  const [rows, total, totals] = await Promise.all([
    prisma.prelaunchRegistration.findMany({
      where,
      orderBy: { lastSubmittedAt: 'desc' },
      skip: (q.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, fullName: true, phoneNumber: true, pincode: true, locality: true, status: true, itemCount: true,
        totalQuantity: true, cartValuePaise: true, submitCount: true, lastSubmittedAt: true, userId: true,
        reward: { select: { status: true, amountPaise: true } },
      },
    }),
    prisma.prelaunchRegistration.count({ where }),
    prisma.prelaunchRegistration.aggregate({ where, _sum: { cartValuePaise: true } }),
  ]);
  return {
    items: rows.map(({ phoneNumber, ...r }) => ({ ...r, phone: maskPhone(phoneNumber) })),
    total,
    page: q.page,
    pageSize,
    totalCartValuePaise: totals._sum.cartValuePaise ?? 0,
  };
}

export async function getPrelaunchAdmin(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Registration');
  const reg = await prisma.prelaunchRegistration.findUnique({
    where: { id },
    include: {
      items: { orderBy: { createdAt: 'asc' } },
      reward: true,
      campaign: { select: { name: true, slug: true } },
      user: { select: { id: true, name: true } },
    },
  });
  if (!reg) throw notFound('Registration');
  return reg;
}
