import { calculatePercentageDiscountCents, fromScaledInt } from './money.js';

export type CouponType = 'percentage' | 'fixed';

export interface CouponRecord {
  id: number;
  code: string;
  type: CouponType;
  valueScaled: number;
  startsAt: string | null;
  expiresAt: string;
  maxUsesTotal: number;
  maxUsesPerUser: number;
  usedCount: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CouponDTO {
  id: number;
  code: string;
  type: CouponType;
  value: number;
  startsAt: string | null;
  expiresAt: string;
  maxUsesTotal: number;
  maxUsesPerUser: number;
  usedCount: number;
  remainingUsesTotal: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AppliedCouponBreakdown {
  code: string;
  type: CouponType;
  value: number;
  discountApplied: number;
  discountCents: number;
}

export interface DiscountComputation {
  items: AppliedCouponBreakdown[];
  requestDiscountCents: number;
  cumulativeDiscountCents: number;
  finalTotalCents: number;
}

/**
 * Normalizes a coupon code for consistent lookups and storage.
 */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

export function toCouponDTO(record: CouponRecord): CouponDTO {
  return {
    id: record.id,
    code: record.code,
    type: record.type,
    value: fromScaledInt(record.valueScaled),
    startsAt: record.startsAt,
    expiresAt: record.expiresAt,
    maxUsesTotal: record.maxUsesTotal,
    maxUsesPerUser: record.maxUsesPerUser,
    usedCount: record.usedCount,
    remainingUsesTotal: Math.max(0, record.maxUsesTotal - record.usedCount),
    isActive: record.isActive,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * Computes coupon discounts sequentially with percentage evaluated before fixed
 * and total discount clamped so the order total never becomes negative.
 */
export function computeOrderDiscounts(
  originalTotalCents: number,
  alreadyDiscountedCents: number,
  coupons: CouponRecord[]
): DiscountComputation {
  let remainingCents = Math.max(0, originalTotalCents - alreadyDiscountedCents);

  // Evaluate percentage coupons first so discount totals do not depend on input order.
  const indexed = coupons.map((coupon, index) => ({ coupon, index }));
  const evaluationOrder = [...indexed].sort((a, b) => {
    if (a.coupon.type === b.coupon.type) {
      return a.index - b.index;
    }
    return a.coupon.type === 'percentage' ? -1 : 1;
  });

  const discountByIndex = new Map<number, number>();
  let requestDiscountCents = 0;

  for (const { coupon, index } of evaluationOrder) {
    const rawDiscountCents =
      coupon.type === 'percentage'
        ? calculatePercentageDiscountCents(originalTotalCents, coupon.valueScaled)
        : coupon.valueScaled;

    const appliedCents = Math.max(0, Math.min(rawDiscountCents, remainingCents));
    remainingCents -= appliedCents;
    requestDiscountCents += appliedCents;
    discountByIndex.set(index, appliedCents);
  }

  const items: AppliedCouponBreakdown[] = coupons.map((coupon, index) => {
    const discountCents = discountByIndex.get(index) ?? 0;
    return {
      code: coupon.code,
      type: coupon.type,
      value: fromScaledInt(coupon.valueScaled),
      discountApplied: fromScaledInt(discountCents),
      discountCents,
    };
  });

  const cumulativeDiscountCents = alreadyDiscountedCents + requestDiscountCents;
  const finalTotalCents = Math.max(0, originalTotalCents - cumulativeDiscountCents);

  return {
    items,
    requestDiscountCents,
    cumulativeDiscountCents,
    finalTotalCents,
  };
}
