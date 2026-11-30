import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestContext, createTestContext } from './helpers.js';

describe('Coupon Redemption Rules & Edge Cases', () => {
  let ctx: TestContext;

  async function createCoupon(payload: Record<string, unknown>) {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload,
    });
    expect(res.statusCode).toBe(201);
    return res.json();
  }

  beforeEach(async () => {
    ctx = await createTestContext('2026-11-29T12:00:00.000Z');
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('calculates percentage and fixed discounts accurately without floating-point drift', async () => {
    await createCoupon({
      code: 'PCT10',
      type: 'percentage',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 5,
    });

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        userId: 'user-1',
        orderTotal: 19.99,
        couponCodes: ['pct10'],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      orderTotal: 19.99,
      discountApplied: 2,
      totalOrderDiscount: 2,
      finalTotal: 17.99,
    });
  });

  it('never lets discount make order total negative (single fixed, stacked fixed, 100%, zero total)', async () => {
    await createCoupon({
      code: 'FIX50',
      type: 'fixed',
      value: 50,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 5,
    });
    await createCoupon({
      code: 'FIX30',
      type: 'fixed',
      value: 30,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 5,
    });
    await createCoupon({
      code: 'FREE100',
      type: 'percentage',
      value: 100,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 5,
    });

    // Single fixed larger than orderTotal
    const single = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        userId: 'user-1',
        orderTotal: 30,
        couponCodes: ['FIX50'],
      },
    });
    expect(single.statusCode).toBe(200);
    expect(single.json()).toMatchObject({
      orderTotal: 30,
      discountApplied: 30,
      finalTotal: 0,
    });

    // Stacked fixed coupons exceeding orderTotal
    const stacked = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        userId: 'user-2',
        orderTotal: 60,
        couponCodes: ['FIX50', 'FIX30'],
      },
    });
    expect(stacked.statusCode).toBe(200);
    expect(stacked.json()).toMatchObject({
      orderTotal: 60,
      discountApplied: 60,
      finalTotal: 0,
      appliedCoupons: [
        { code: 'FIX50', discountApplied: 50 },
        { code: 'FIX30', discountApplied: 10 },
      ],
    });

    // 100% percentage + fixed coupon combined on same order
    const pctPlusFixed = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        userId: 'user-3',
        orderTotal: 45,
        couponCodes: ['FIX30', 'FREE100'],
      },
    });
    expect(pctPlusFixed.statusCode).toBe(200);
    expect(pctPlusFixed.json()).toMatchObject({
      orderTotal: 45,
      discountApplied: 45,
      finalTotal: 0,
    });

    // Zero orderTotal edge case
    const zeroOrder = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        userId: 'user-4',
        orderTotal: 0,
        couponCodes: ['FIX30'],
      },
    });
    expect(zeroOrder.statusCode).toBe(200);
    expect(zeroOrder.json()).toMatchObject({
      orderTotal: 0,
      discountApplied: 0,
      finalTotal: 0,
    });

    // Sequential redemptions clamping cumulative discount to 0
    const seqClamp1 = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        orderId: 'order-clamp-seq',
        userId: 'user-5',
        orderTotal: 50,
        couponCodes: ['FIX30'],
      },
    });
    expect(seqClamp1.statusCode).toBe(200);
    expect(seqClamp1.json()).toMatchObject({ discountApplied: 30, finalTotal: 20 });

    const seqClamp2 = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        orderId: 'order-clamp-seq',
        userId: 'user-5',
        orderTotal: 50,
        couponCodes: ['FIX50'],
      },
    });
    expect(seqClamp2.statusCode).toBe(200);
    expect(seqClamp2.json()).toMatchObject({
      discountApplied: 20,
      totalOrderDiscount: 50,
      finalTotal: 0,
    });

    const missingOrder = await ctx.app.inject({
      method: 'GET',
      url: '/orders/does-not-exist',
    });
    expect(missingOrder.statusCode).toBe(404);
    expect(missingOrder.json().error.code).toBe('ORDER_NOT_FOUND');

    // Negative orderTotal rejected
    const negOrder = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        userId: 'user-4',
        orderTotal: -10,
        couponCodes: ['FIX30'],
      },
    });
    expect(negOrder.statusCode).toBe(400);
  });

  it('enforces startsAt, expiresAt boundary, and isActive status', async () => {
    await createCoupon({
      code: 'WINDOW',
      type: 'fixed',
      value: 10,
      startsAt: '2026-11-29T13:00:00.000Z',
      expiresAt: '2026-11-29T14:00:00.000Z',
      maxUsesTotal: 5,
      maxUsesPerUser: 5,
    });

    // Before startsAt
    const beforeStart = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 50, couponCodes: ['WINDOW'] },
    });
    expect(beforeStart.statusCode).toBe(422);
    expect(beforeStart.json().error.code).toBe('COUPON_NOT_STARTED');

    // Exactly at startsAt -> valid
    ctx.clock.set('2026-11-29T13:00:00.000Z');
    const atStart = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 50, couponCodes: ['WINDOW'] },
    });
    expect(atStart.statusCode).toBe(200);

    // 1ms before expiresAt -> valid
    ctx.clock.set('2026-11-29T13:59:59.999Z');
    const beforeExpiry = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 50, couponCodes: ['WINDOW'] },
    });
    expect(beforeExpiry.statusCode).toBe(200);

    // Exactly at expiresAt -> expired
    ctx.clock.set('2026-11-29T14:00:00.000Z');
    const atExpiry = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 50, couponCodes: ['WINDOW'] },
    });
    expect(atExpiry.statusCode).toBe(422);
    expect(atExpiry.json().error.code).toBe('COUPON_EXPIRED');

    // Inactive coupon
    await createCoupon({
      code: 'DISABLED',
      type: 'fixed',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 5,
      maxUsesPerUser: 5,
      isActive: false,
    });
    const inactiveRes = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 50, couponCodes: ['DISABLED'] },
    });
    expect(inactiveRes.statusCode).toBe(422);
    expect(inactiveRes.json().error.code).toBe('COUPON_INACTIVE');
  });

  it('enforces maxUsesPerUser and maxUsesTotal limits', async () => {
    await createCoupon({
      code: 'LIMITED',
      type: 'fixed',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 3,
      maxUsesPerUser: 2,
    });

    // User 1 uses twice (allowed)
    for (let i = 0; i < 2; i += 1) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/coupons/redeem',
        payload: { userId: 'user-1', orderTotal: 100, couponCodes: ['LIMITED'] },
      });
      expect(res.statusCode).toBe(200);
    }

    // User 1 third use blocked by per-user limit
    const user1Third = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'user-1', orderTotal: 100, couponCodes: ['LIMITED'] },
    });
    expect(user1Third.statusCode).toBe(409);
    expect(user1Third.json().error.code).toBe('COUPON_USER_LIMIT_REACHED');

    // User 2 takes the 3rd (last) global use
    const user2First = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'user-2', orderTotal: 100, couponCodes: ['LIMITED'] },
    });
    expect(user2First.statusCode).toBe(200);

    // User 3 blocked by total limit
    const user3First = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'user-3', orderTotal: 100, couponCodes: ['LIMITED'] },
    });
    expect(user3First.statusCode).toBe(409);
    expect(user3First.json().error.code).toBe('COUPON_TOTAL_LIMIT_REACHED');
  });

  it('forbids combining two percentage coupons while allowing fixed + fixed and percentage + fixed', async () => {
    await createCoupon({
      code: 'PCT10',
      type: 'percentage',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 10,
    });
    await createCoupon({
      code: 'PCT20',
      type: 'percentage',
      value: 20,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 10,
    });
    await createCoupon({
      code: 'FIX15',
      type: 'fixed',
      value: 15,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 10,
    });

    // Two percentage coupons in same request -> rejected, neither consumed
    const twoPct = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 100, couponCodes: ['PCT10', 'PCT20'] },
    });
    expect(twoPct.statusCode).toBe(409);
    expect(twoPct.json().error.code).toBe('PERCENTAGE_COUPON_COMBINATION_NOT_ALLOWED');

    const pct10Info = await ctx.app.inject({ method: 'GET', url: '/coupons/PCT10' });
    expect(pct10Info.json().usedCount).toBe(0);

    // Percentage + Fixed in same request (either order gives identical total)
    const pctThenFix = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 100, couponCodes: ['PCT10', 'FIX15'] },
    });
    expect(pctThenFix.statusCode).toBe(200);
    expect(pctThenFix.json().finalTotal).toBe(75);

    const fixThenPct = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u2', orderTotal: 100, couponCodes: ['FIX15', 'PCT10'] },
    });
    expect(fixThenPct.statusCode).toBe(200);
    expect(fixThenPct.json().finalTotal).toBe(75);

    // Sequential combination on same orderId: PCT10 then PCT20 rejected, then FIX15 allowed
    const seq1 = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { orderId: 'ord-seq', userId: 'u3', orderTotal: 100, couponCodes: ['PCT10'] },
    });
    expect(seq1.statusCode).toBe(200);
    expect(seq1.json().finalTotal).toBe(90);

    const seqPctConflict = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { orderId: 'ord-seq', userId: 'u3', orderTotal: 100, couponCodes: ['PCT20'] },
    });
    expect(seqPctConflict.statusCode).toBe(409);
    expect(seqPctConflict.json().error.code).toBe('PERCENTAGE_COUPON_COMBINATION_NOT_ALLOWED');

    const seqFixAllowed = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { orderId: 'ord-seq', userId: 'u3', orderTotal: 100, couponCodes: ['FIX15'] },
    });
    expect(seqFixAllowed.statusCode).toBe(200);
    expect(seqFixAllowed.json()).toMatchObject({
      discountApplied: 15,
      totalOrderDiscount: 25,
      finalTotal: 75,
    });
  });

  it('rejects duplicate coupons in one request, duplicate application to same order, and order mismatches', async () => {
    await createCoupon({
      code: 'FIX10',
      type: 'fixed',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 10,
    });

    // Duplicate in same request
    const dupInReq = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 100, couponCodes: ['FIX10', 'fix10'] },
    });
    expect(dupInReq.statusCode).toBe(400);
    expect(dupInReq.json().error.code).toBe('DUPLICATE_COUPON_IN_REQUEST');

    // First application to order-1
    const first = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { orderId: 'order-1', userId: 'u1', orderTotal: 100, couponCodes: ['FIX10'] },
    });
    expect(first.statusCode).toBe(200);

    // Same coupon on same orderId again -> 409
    const dupOrder = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { orderId: 'order-1', userId: 'u1', orderTotal: 100, couponCodes: ['FIX10'] },
    });
    expect(dupOrder.statusCode).toBe(409);
    expect(dupOrder.json().error.code).toBe('COUPON_ALREADY_APPLIED_TO_ORDER');

    // Mismatched orderTotal or userId on existing orderId
    const mismatch = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { orderId: 'order-1', userId: 'u2', orderTotal: 100, couponCodes: ['FIX10'] },
    });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json().error.code).toBe('ORDER_MISMATCH');
  });

  it('rolls back entire batch atomically if a later coupon fails and supports non-mutating preview', async () => {
    await createCoupon({
      code: 'GOOD10',
      type: 'fixed',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 1,
      maxUsesPerUser: 1,
    });
    await createCoupon({
      code: 'EXPIRED5',
      type: 'fixed',
      value: 5,
      expiresAt: '2026-11-29T11:00:00.000Z',
      maxUsesTotal: 5,
      maxUsesPerUser: 5,
    });

    // Preview GOOD10 does not consume it
    const previewRes = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/preview',
      payload: { userId: 'u1', orderTotal: 100, couponCodes: ['GOOD10'] },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json()).toMatchObject({
      discountApplied: 10,
      finalTotal: 90,
      redeemedAt: null,
    });

    // Batch with GOOD10 + EXPIRED5 fails atomically -> GOOD10 still unused
    const batchFail = await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: { userId: 'u1', orderTotal: 100, couponCodes: ['GOOD10', 'EXPIRED5'] },
    });
    expect(batchFail.statusCode).toBe(422);
    expect(batchFail.json().error.code).toBe('COUPON_EXPIRED');

    const goodInfo = await ctx.app.inject({ method: 'GET', url: '/coupons/GOOD10' });
    expect(goodInfo.json().usedCount).toBe(0);
    expect(goodInfo.json().remainingUsesTotal).toBe(1);
  });
});
