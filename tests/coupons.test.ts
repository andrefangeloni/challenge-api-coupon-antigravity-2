import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { TestContext, createTestContext } from './helpers.js';

describe('Coupons CRUD & Validation', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext('2026-11-29T12:00:00.000Z');
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('responds ok on GET /health', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('creates percentage and fixed coupons, normalizing code to uppercase', async () => {
    const pctRes = await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: '  save15  ',
        type: 'percentage',
        value: 15,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 50,
        maxUsesPerUser: 2,
      },
    });

    expect(pctRes.statusCode).toBe(201);
    const pctBody = pctRes.json();
    expect(pctBody).toMatchObject({
      code: 'SAVE15',
      type: 'percentage',
      value: 15,
      startsAt: null,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 50,
      maxUsesPerUser: 2,
      usedCount: 0,
      remainingUsesTotal: 50,
      isActive: true,
    });

    const fixedRes = await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: 'welcome-25',
        type: 'fixed',
        value: 25.5,
        startsAt: '2026-11-29T00:00:00.000Z',
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 10,
        maxUsesPerUser: 1,
      },
    });

    expect(fixedRes.statusCode).toBe(201);
    expect(fixedRes.json()).toMatchObject({
      code: 'WELCOME-25',
      type: 'fixed',
      value: 25.5,
    });
  });

  it('rejects duplicate coupon codes regardless of case', async () => {
    await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: 'BLACKFRIDAY',
        type: 'percentage',
        value: 20,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 10,
        maxUsesPerUser: 1,
      },
    });

    const dupRes = await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: 'blackfriday',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 10,
        maxUsesPerUser: 1,
      },
    });

    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().error.code).toBe('COUPON_CODE_ALREADY_EXISTS');
  });

  it('validates invalid payloads (code format, values, decimals, dates, limits)', async () => {
    const invalidPayloads = [
      {
        code: 'A',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'BAD SPACE',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'ZERO_VAL',
        type: 'fixed',
        value: 0,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'OVER_100',
        type: 'percentage',
        value: 100.01,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'THREE_DEC',
        type: 'fixed',
        value: 10.123,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'BAD_DATE',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-02-30T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'INVERTED_DATES',
        type: 'fixed',
        value: 10,
        startsAt: '2026-12-31T23:59:59.000Z',
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
      {
        code: 'ZERO_LIMIT',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 0,
        maxUsesPerUser: 1,
      },
      {
        code: 'FLOAT_LIMIT',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1.5,
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/coupons',
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('retrieves, lists, filters, and updates coupon active status', async () => {
    await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: 'ACTIVE10',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
      },
    });
    await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: 'PAUSED10',
        type: 'fixed',
        value: 10,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 1,
        isActive: false,
      },
    });

    const getRes = await ctx.app.inject({ method: 'GET', url: '/coupons/active10' });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().code).toBe('ACTIVE10');

    const missingRes = await ctx.app.inject({ method: 'GET', url: '/coupons/UNKNOWN' });
    expect(missingRes.statusCode).toBe(404);
    expect(missingRes.json().error.code).toBe('COUPON_NOT_FOUND');

    const activeList = await ctx.app.inject({ method: 'GET', url: '/coupons?active=true' });
    expect(activeList.statusCode).toBe(200);
    expect(activeList.json().coupons).toHaveLength(1);
    expect(activeList.json().coupons[0].code).toBe('ACTIVE10');

    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/coupons/ACTIVE10',
      payload: { isActive: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().isActive).toBe(false);
  });

  it('persists coupons and redemptions in SQLite across application restarts', async () => {
    await ctx.app.inject({
      method: 'POST',
      url: '/coupons',
      payload: {
        code: 'PERSIST20',
        type: 'fixed',
        value: 20,
        expiresAt: '2026-12-31T23:59:59.000Z',
        maxUsesTotal: 5,
        maxUsesPerUser: 2,
      },
    });

    await ctx.app.inject({
      method: 'POST',
      url: '/coupons/redeem',
      payload: {
        orderId: 'order-persist-1',
        userId: 'user-1',
        orderTotal: 100,
        couponCodes: ['PERSIST20'],
      },
    });

    await ctx.app.close();

    const reopenedApp = await buildApp({
      dbPath: ctx.dbPath,
      clock: ctx.clock.now,
    });
    ctx.app = reopenedApp;

    const couponRes = await reopenedApp.inject({ method: 'GET', url: '/coupons/PERSIST20' });
    expect(couponRes.statusCode).toBe(200);
    expect(couponRes.json().usedCount).toBe(1);
    expect(couponRes.json().remainingUsesTotal).toBe(4);

    const orderRes = await reopenedApp.inject({
      method: 'GET',
      url: '/orders/order-persist-1',
    });
    expect(orderRes.statusCode).toBe(200);
    expect(orderRes.json()).toMatchObject({
      orderId: 'order-persist-1',
      orderTotal: 100,
      totalDiscount: 20,
      finalTotal: 80,
    });
  });
});
