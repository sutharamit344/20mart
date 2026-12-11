/** Cart / order DTOs shared by the storefront client and the server services. All money is integer paise. */

export type CartLineState = 'ok' | 'insufficient' | 'out_of_stock' | 'unavailable';

export interface CartLine {
  id: string;
  productId: string;
  categoryId: string;
  variantId: string | null;
  inventoryId: string | null;
  slug: string;
  name: string;
  sku: string;
  variantName: string | null;
  brandName: string | null;
  imageUrl: string | null;
  unitPricePaise: number;
  mrpPaise: number;
  addedPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
  /** Max quantity allowed right now (min of stock and per-line cap). */
  maxQty: number;
  state: CartLineState;
  priceChanged: boolean;
  message: string | null;
}

/** Coupon applied to a cart, re-validated by the server on every read. */
export interface AppliedCoupon {
  code: string;
  title: string;
  /** Discount the coupon gives on the current cart (0 when not valid right now). */
  discountPaise: number;
  valid: boolean;
  /** Why it does not apply right now (e.g. "Add ₹40 more to use this coupon"). */
  message: string | null;
}

export interface CartView {
  customKitSavingsPaise?: number;
  kitGroups?: { id: string; kitId?: string; kitSlug?: string | null; customOffer?: boolean; name: string; sellingPricePaise?: number | null; lines: { lineId: string; quantity: number }[] }[];
  id: string | null;
  lines: CartLine[];
  totalQuantity: number;
  /** Subtotal of purchasable lines only; computed on the server. */
  subtotalPaise: number;
  /** Coupon discount on the current subtotal (server-computed; 0 without a valid coupon). */
  discountPaise: number;
  coupon: AppliedCoupon | null;
  hasIssues: boolean;
  maxQtyPerLine: number;
}

export const EMPTY_CART: CartView = { id: null, lines: [], totalQuantity: 0, subtotalPaise: 0, discountPaise: 0, coupon: null, hasIssues: false, maxQtyPerLine: 10 };

export interface SavedAddress {
  id: string;
  name: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  country: string;
  type: string;
  isDefault: boolean;
}

export type OrderStatusCode =
  | 'PENDING'
  | 'CONFIRMED'
  | 'PROCESSING'
  | 'PACKED'
  | 'READY_FOR_DISPATCH'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'FAILED'
  | 'REFUNDED';

export type PaymentStatusCode = 'PENDING' | 'PAID' | 'FAILED' | 'REFUND_PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED';

/** Customer-facing fulfilment steps (the timeline shown in tracking). */
export const FULFILMENT_STEPS: { status: OrderStatusCode; label: string }[] = [
  { status: 'PENDING', label: 'Order placed' },
  { status: 'CONFIRMED', label: 'Confirmed' },
  { status: 'PROCESSING', label: 'Processing' },
  { status: 'PACKED', label: 'Packed' },
  { status: 'READY_FOR_DISPATCH', label: 'Ready for dispatch' },
  { status: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
  { status: 'DELIVERED', label: 'Delivered' },
];

export const PAYMENT_STATUS_LABEL: Record<PaymentStatusCode, string> = {
  PENDING: 'Payment pending',
  PAID: 'Paid',
  FAILED: 'Payment failed',
  REFUND_PENDING: 'Refund in progress',
  PARTIALLY_REFUNDED: 'Partially refunded',
  REFUNDED: 'Refunded',
};

/**
 * Payment status to SHOW for an order. Payment rows are the source of truth: cancelling an order
 * marks its pending payment rows FAILED ("Order cancelled") but leaves the order's own summary
 * field at PENDING, so a cancelled order would otherwise read "pending" forever. A cancelled order
 * can never be paid, so it is shown as FAILED. Display only — stored values are not changed.
 */
export function displayPaymentStatus(o: { status: string; paymentStatus: PaymentStatusCode }): PaymentStatusCode {
  return o.status === 'CANCELLED' && o.paymentStatus === 'PENDING' ? 'FAILED' : o.paymentStatus;
}

/**
 * Ordering closed store-wide: delivery switched off or no payment method enabled (outside pre-launch,
 * where the cart is a shopping list). The server refuses such orders regardless; this drives messaging only.
 */
export function isOrderingPaused(info: { deliveryEnabled: boolean; paymentMethods: readonly string[]; prelaunchMode?: boolean } | null | undefined): boolean {
  return !!info && !info.prelaunchMode && (!info.deliveryEnabled || info.paymentMethods.length === 0);
}

/** Customer wording: a cancelled order that was never paid was simply not charged (not a failed payment). */
export function customerPaymentLabel(o: { status: string; paymentStatus: PaymentStatusCode }): string {
  const s = displayPaymentStatus(o);
  return o.status === 'CANCELLED' && s === 'FAILED' ? 'Not charged' : PAYMENT_STATUS_LABEL[s];
}

export const INDIAN_STATE_NAMES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
] as const;
