import path from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestContext, createTestContext } from './helpers.js';

describe('Concurrency Safety on Coupon Redemption', () => {
  let ctx: TestContext;
  let baseUrl: string;

  beforeEach(async () => {
    ctx = await createTestContext('2026-11-29T12:00:00.000Z');
    baseUrl = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  async function createCoupon(payload: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}/coupons`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(201);
    return res.json();
  }

  it('allows only one of two simultaneous HTTP requests to redeem the last available global use', async () => {
    await createCoupon({
      code: 'LASTONE',
      type: 'fixed',
      value: 25,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 3,
      maxUsesPerUser: 1,
    });

    // Consume 2 uses sequentially, leaving 1 last available use
    for (const userId of ['u1', 'u2']) {
      const res = await fetch(`${baseUrl}/coupons/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userId,
          orderTotal: 100,
          couponCodes: ['LASTONE'],
        }),
      });
      expect(res.status).toBe(200);
    }

    // Fire 2 simultaneous requests for the single remaining use
    const responses = await Promise.all([
      fetch(`${baseUrl}/coupons/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userId: 'u3',
          orderTotal: 100,
          couponCodes: ['LASTONE'],
        }),
      }),
      fetch(`${baseUrl}/coupons/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userId: 'u4',
          orderTotal: 100,
          couponCodes: ['LASTONE'],
        }),
      }),
    ]);

    const bodies = await Promise.all(responses.map((r) => r.json()));
    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const failure = bodies.find((b) => 'error' in b);
    expect(failure?.error.code).toBe('COUPON_TOTAL_LIMIT_REACHED');

    const couponRes = await fetch(`${baseUrl}/coupons/LASTONE`);
    const coupon = (await couponRes.json()) as { usedCount: number; remainingUsesTotal: number };
    expect(coupon.usedCount).toBe(3);
    expect(coupon.remainingUsesTotal).toBe(0);

    const db = new Database(ctx.dbPath, { readonly: true });
    const row = db
      .prepare('SELECT COUNT(*) AS count FROM coupon_redemptions')
      .get() as { count: number };
    db.close();
    expect(row.count).toBe(3);
  });

  it('prevents overselling under a burst of 20 simultaneous HTTP requests for 1 total use', async () => {
    await createCoupon({
      code: 'FLASH1',
      type: 'percentage',
      value: 20,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 1,
      maxUsesPerUser: 1,
    });

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        fetch(`${baseUrl}/coupons/redeem`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            userId: `burst-user-${i}`,
            orderTotal: 100,
            couponCodes: ['FLASH1'],
          }),
        })
      )
    );

    const okCount = responses.filter((r) => r.status === 200).length;
    const conflictCount = responses.filter((r) => r.status === 409).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(19);

    const couponRes = await fetch(`${baseUrl}/coupons/FLASH1`);
    const coupon = (await couponRes.json()) as { usedCount: number };
    expect(coupon.usedCount).toBe(1);
  });

  it('allows only one of 10 simultaneous HTTP requests from the same user when maxUsesPerUser is 1', async () => {
    await createCoupon({
      code: 'PERUSER1',
      type: 'fixed',
      value: 15,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 50,
      maxUsesPerUser: 1,
    });

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        fetch(`${baseUrl}/coupons/redeem`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            orderId: `same-user-order-${i}`,
            userId: 'same-user',
            orderTotal: 100,
            couponCodes: ['PERUSER1'],
          }),
        })
      )
    );

    const okCount = responses.filter((r) => r.status === 200).length;
    const conflictCount = responses.filter((r) => r.status === 409).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(9);

    const bodies = await Promise.all(responses.map((r) => r.json()));
    for (const body of bodies) {
      if ('error' in body) {
        expect(body.error.code).toBe('COUPON_USER_LIMIT_REACHED');
      }
    }
  });

  it('prevents concurrent race to apply two percentage coupons to the same orderId', async () => {
    await createCoupon({
      code: 'RACEPCT1',
      type: 'percentage',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 5,
    });
    await createCoupon({
      code: 'RACEPCT2',
      type: 'percentage',
      value: 20,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 10,
      maxUsesPerUser: 5,
    });

    const responses = await Promise.all([
      fetch(`${baseUrl}/coupons/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: 'shared-order-pct',
          userId: 'u1',
          orderTotal: 100,
          couponCodes: ['RACEPCT1'],
        }),
      }),
      fetch(`${baseUrl}/coupons/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: 'shared-order-pct',
          userId: 'u1',
          orderTotal: 100,
          couponCodes: ['RACEPCT2'],
        }),
      }),
    ]);

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const bodies = await Promise.all(responses.map((r) => r.json()));
    const conflict = bodies.find((b) => 'error' in b);
    expect(conflict?.error.code).toBe('PERCENTAGE_COUPON_COMBINATION_NOT_ALLOWED');
  });

  it('serializes simultaneous OS worker_threads accessing independent SQLite connections on the same DB file', async () => {
    await createCoupon({
      code: 'THREADRACE',
      type: 'fixed',
      value: 10,
      expiresAt: '2026-12-31T23:59:59.000Z',
      maxUsesTotal: 1,
      maxUsesPerUser: 1,
    });

    const dbModulePath = path.resolve('src/db/database.ts');
    const repoModulePath = path.resolve('src/repositories/coupon-repository.ts');

    const workerCount = 4;
    const barrier = new SharedArrayBuffer(4);

    const workerCode = `
      const { parentPort, workerData } = require('node:worker_threads');
      (async () => {
        const { tsImport } = await import('tsx/esm/api');
        const { createDatabase } = await tsImport(workerData.dbModulePath, __filename);
        const { CouponRepository } = await tsImport(workerData.repoModulePath, __filename);
        const db = createDatabase(workerData.dbPath);
        const repo = new CouponRepository(db);
        const view = new Int32Array(workerData.barrier);

        // Synchronize all threads to enter redeemCoupons together
        const arrived = Atomics.add(view, 0, 1) + 1;
        if (arrived === workerData.workerCount) {
          Atomics.notify(view, 0);
        } else {
          while (true) {
            const current = Atomics.load(view, 0);
            if (current >= workerData.workerCount) {
              break;
            }
            Atomics.wait(view, 0, current, 50);
          }
        }

        try {
          const result = repo.redeemCoupons({
            orderId: 'thread-order-' + workerData.index,
            userId: 'thread-user-' + workerData.index,
            originalTotalCents: 10000,
            couponCodes: ['THREADRACE'],
            nowIso: '2026-11-29T12:00:00.000Z',
          });
          parentPort.postMessage({ ok: true, result });
        } catch (err) {
          parentPort.postMessage({ ok: false, code: err.code ?? err.message });
        } finally {
          db.close();
        }
      })().catch((err) => {
        parentPort.postMessage({ ok: false, code: err?.message ?? String(err) });
      });
    `;

    const results = await Promise.all(
      Array.from(
        { length: workerCount },
        (_, index) =>
          new Promise<{ ok: boolean; code?: string }>((resolve, reject) => {
            const worker = new Worker(workerCode, {
              eval: true,
              workerData: {
                index,
                workerCount,
                barrier,
                dbPath: ctx.dbPath,
                dbModulePath,
                repoModulePath,
              },
            });
            worker.on('message', resolve);
            worker.on('error', reject);
          })
      )
    );

    const successes = results.filter((r) => r.ok);
    const failures = results.filter((r) => !r.ok);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(workerCount - 1);
    for (const fail of failures) {
      expect(fail.code).toBe('COUPON_TOTAL_LIMIT_REACHED');
    }

    const couponRes = await fetch(`${baseUrl}/coupons/THREADRACE`);
    const coupon = (await couponRes.json()) as { usedCount: number };
    expect(coupon.usedCount).toBe(1);
  });
});
