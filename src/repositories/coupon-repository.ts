import Database from 'better-sqlite3';
import {
  CouponRecord,
  CouponType,
  DiscountComputation,
  computeOrderDiscounts,
  normalizeCouponCode,
} from '../domain/coupon.js';
import {
  CouponAlreadyAppliedToOrderError,
  CouponCodeExistsError,
  CouponExpiredError,
  CouponInactiveError,
  CouponNotFoundError,
  CouponNotStartedError,
  CouponTotalLimitReachedError,
  CouponUserLimitReachedError,
  DuplicateCouponInRequestError,
  OrderMismatchError,
  OrderNotFoundError,
  PercentageCombinationError,
} from '../domain/errors.js';
import { fromScaledInt } from '../domain/money.js';

interface CouponRow {
  id: number;
  code: string;
  type: CouponType;
  value_scaled: number;
  starts_at: string | null;
  expires_at: string;
  max_uses_total: number;
  max_uses_per_user: number;
  used_count: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface OrderRow {
  id: string;
  user_id: string;
  original_total_cents: number;
  total_discount_cents: number;
  created_at: string;
  updated_at: string;
}

export interface CreateCouponRowInput {
  code: string;
  type: CouponType;
  valueScaled: number;
  startsAt: string | null;
  expiresAt: string;
  maxUsesTotal: number;
  maxUsesPerUser: number;
  isActive: boolean;
  nowIso: string;
}

export interface RedemptionExecutionInput {
  orderId: string | null;
  userId: string;
  originalTotalCents: number;
  couponCodes: string[];
  nowIso: string;
}

export interface RedemptionExecutionOutput {
  orderId: string | null;
  userId: string;
  orderTotal: number;
  discountApplied: number;
  totalOrderDiscount: number;
  finalTotal: number;
  appliedCoupons: Array<{
    code: string;
    type: CouponType;
    value: number;
    discountApplied: number;
  }>;
  redeemedAt: string | null;
}

export interface OrderRedemptionDetail {
  couponCode: string;
  couponType: CouponType;
  couponValue: number;
  discountApplied: number;
  redeemedAt: string;
}

export interface OrderSummary {
  orderId: string;
  userId: string;
  orderTotal: number;
  totalDiscount: number;
  finalTotal: number;
  redemptions: OrderRedemptionDetail[];
  createdAt: string;
  updatedAt: string;
}

function mapCouponRow(row: CouponRow): CouponRecord {
  return {
    id: row.id,
    code: row.code,
    type: row.type,
    valueScaled: row.value_scaled,
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    maxUsesTotal: row.max_uses_total,
    maxUsesPerUser: row.max_uses_per_user,
    usedCount: row.used_count,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

export class CouponRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  createCoupon(input: CreateCouponRowInput): CouponRecord {
    const stmt = this.db.prepare(`
      INSERT INTO coupons (
        code, type, value_scaled, starts_at, expires_at,
        max_uses_total, max_uses_per_user, used_count, is_active,
        created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `);

    try {
      const info = stmt.run(
        input.code,
        input.type,
        input.valueScaled,
        input.startsAt,
        input.expiresAt,
        input.maxUsesTotal,
        input.maxUsesPerUser,
        input.isActive ? 1 : 0,
        input.nowIso,
        input.nowIso
      );

      const created = this.db
        .prepare('SELECT * FROM coupons WHERE id = ?')
        .get(info.lastInsertRowid) as CouponRow;
      return mapCouponRow(created);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new CouponCodeExistsError(input.code);
      }
      throw err;
    }
  }

  listCoupons(filter?: { active?: boolean }): CouponRecord[] {
    let rows: CouponRow[];
    if (filter?.active !== undefined) {
      rows = this.db
        .prepare('SELECT * FROM coupons WHERE is_active = ? ORDER BY id DESC')
        .all(filter.active ? 1 : 0) as CouponRow[];
    } else {
      rows = this.db.prepare('SELECT * FROM coupons ORDER BY id DESC').all() as CouponRow[];
    }
    return rows.map(mapCouponRow);
  }

  getCouponByCode(code: string): CouponRecord | null {
    const normalized = normalizeCouponCode(code);
    const row = this.db
      .prepare('SELECT * FROM coupons WHERE code = ?')
      .get(normalized) as CouponRow | undefined;
    return row ? mapCouponRow(row) : null;
  }

  updateCouponStatus(code: string, isActive: boolean, nowIso: string): CouponRecord {
    const normalized = normalizeCouponCode(code);
    const result = this.db
      .prepare('UPDATE coupons SET is_active = ?, updated_at = ? WHERE code = ?')
      .run(isActive ? 1 : 0, nowIso, normalized);

    if (result.changes === 0) {
      throw new CouponNotFoundError(normalized);
    }

    const updated = this.db
      .prepare('SELECT * FROM coupons WHERE code = ?')
      .get(normalized) as CouponRow;
    return mapCouponRow(updated);
  }

  getOrderSummary(orderId: string): OrderSummary {
    const order = this.db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(orderId) as OrderRow | undefined;

    if (!order) {
      throw new OrderNotFoundError(orderId);
    }

    const rows = this.db
      .prepare(`
        SELECT
          c.code AS coupon_code,
          c.type AS coupon_type,
          c.value_scaled AS coupon_value_scaled,
          r.discount_cents AS discount_cents,
          r.redeemed_at AS redeemed_at
        FROM coupon_redemptions r
        JOIN coupons c ON c.id = r.coupon_id
        WHERE r.order_id = ?
        ORDER BY r.id ASC
      `)
      .all(orderId) as Array<{
      coupon_code: string;
      coupon_type: CouponType;
      coupon_value_scaled: number;
      discount_cents: number;
      redeemed_at: string;
    }>;

    return {
      orderId: order.id,
      userId: order.user_id,
      orderTotal: fromScaledInt(order.original_total_cents),
      totalDiscount: fromScaledInt(order.total_discount_cents),
      finalTotal: fromScaledInt(
        Math.max(0, order.original_total_cents - order.total_discount_cents)
      ),
      redemptions: rows.map((row) => ({
        couponCode: row.coupon_code,
        couponType: row.coupon_type,
        couponValue: fromScaledInt(row.coupon_value_scaled),
        discountApplied: fromScaledInt(row.discount_cents),
        redeemedAt: row.redeemed_at,
      })),
      createdAt: order.created_at,
      updatedAt: order.updated_at,
    };
  }

  previewRedemption(input: RedemptionExecutionInput): RedemptionExecutionOutput {
    const tx = this.db.transaction(() => this.executePlan(input, false));
    return tx.deferred();
  }

  redeemCoupons(
    input: RedemptionExecutionInput & { orderId: string }
  ): RedemptionExecutionOutput {
    // BEGIN IMMEDIATE acquires SQLite's write lock upfront, serializing concurrent redemptions.
    const tx = this.db.transaction(() => this.executePlan(input, true));
    return tx.immediate();
  }

  private executePlan(
    input: RedemptionExecutionInput,
    commit: boolean
  ): RedemptionExecutionOutput {
    const normalizedCodes = input.couponCodes.map(normalizeCouponCode);
    const seenCodes = new Set<string>();
    for (const code of normalizedCodes) {
      if (seenCodes.has(code)) {
        throw new DuplicateCouponInRequestError(code);
      }
      seenCodes.add(code);
    }

    let existingOrder: OrderRow | undefined;
    const existingCouponIds = new Set<number>();
    let existingPercentageCount = 0;
    let alreadyDiscountedCents = 0;

    if (input.orderId !== null) {
      existingOrder = this.db
        .prepare('SELECT * FROM orders WHERE id = ?')
        .get(input.orderId) as OrderRow | undefined;

      if (existingOrder) {
        if (
          existingOrder.user_id !== input.userId ||
          existingOrder.original_total_cents !== input.originalTotalCents
        ) {
          throw new OrderMismatchError(input.orderId);
        }

        alreadyDiscountedCents = existingOrder.total_discount_cents;

        const appliedRows = this.db
          .prepare(`
            SELECT c.id AS coupon_id, c.type AS coupon_type
            FROM coupon_redemptions r
            JOIN coupons c ON c.id = r.coupon_id
            WHERE r.order_id = ?
          `)
          .all(input.orderId) as Array<{ coupon_id: number; coupon_type: CouponType }>;

        for (const row of appliedRows) {
          existingCouponIds.add(row.coupon_id);
          if (row.coupon_type === 'percentage') {
            existingPercentageCount += 1;
          }
        }
      }
    }

    const nowMs = Date.parse(input.nowIso);
    const selectCouponStmt = this.db.prepare('SELECT * FROM coupons WHERE code = ?');
    const countUserUsesStmt = this.db.prepare(
      'SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?'
    );

    const coupons: CouponRecord[] = [];
    for (const code of normalizedCodes) {
      const row = selectCouponStmt.get(code) as CouponRow | undefined;
      if (!row) {
        throw new CouponNotFoundError(code);
      }
      const coupon = mapCouponRow(row);

      if (!coupon.isActive) {
        throw new CouponInactiveError(coupon.code);
      }

      if (coupon.startsAt !== null && nowMs < Date.parse(coupon.startsAt)) {
        throw new CouponNotStartedError(coupon.code, coupon.startsAt);
      }

      if (nowMs >= Date.parse(coupon.expiresAt)) {
        throw new CouponExpiredError(coupon.code, coupon.expiresAt);
      }

      if (input.orderId !== null && existingCouponIds.has(coupon.id)) {
        throw new CouponAlreadyAppliedToOrderError(coupon.code, input.orderId);
      }

      if (coupon.usedCount >= coupon.maxUsesTotal) {
        throw new CouponTotalLimitReachedError(coupon.code);
      }

      const { count: userUses } = countUserUsesStmt.get(coupon.id, input.userId) as {
        count: number;
      };
      if (userUses >= coupon.maxUsesPerUser) {
        throw new CouponUserLimitReachedError(coupon.code, input.userId);
      }

      coupons.push(coupon);
    }

    const incomingPercentageCount = coupons.filter((c) => c.type === 'percentage').length;
    if (existingPercentageCount + incomingPercentageCount > 1) {
      throw new PercentageCombinationError();
    }

    const computation: DiscountComputation = computeOrderDiscounts(
      input.originalTotalCents,
      alreadyDiscountedCents,
      coupons
    );

    if (commit) {
      if (input.orderId === null) {
        throw new Error('orderId is required when committing redemptions');
      }

      if (!existingOrder) {
        this.db
          .prepare(`
            INSERT INTO orders (
              id, user_id, original_total_cents, total_discount_cents, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?)
          `)
          .run(
            input.orderId,
            input.userId,
            input.originalTotalCents,
            computation.cumulativeDiscountCents,
            input.nowIso,
            input.nowIso
          );
      } else {
        this.db
          .prepare('UPDATE orders SET total_discount_cents = ?, updated_at = ? WHERE id = ?')
          .run(computation.cumulativeDiscountCents, input.nowIso, input.orderId);
      }

      const incrementUsageStmt = this.db.prepare(`
        UPDATE coupons
        SET used_count = used_count + 1, updated_at = ?
        WHERE id = ? AND used_count < max_uses_total
      `);
      const insertRedemptionStmt = this.db.prepare(`
        INSERT INTO coupon_redemptions (order_id, coupon_id, user_id, discount_cents, redeemed_at)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (let i = 0; i < coupons.length; i += 1) {
        const coupon = coupons[i]!;
        const breakdown = computation.items[i]!;

        const updateResult = incrementUsageStmt.run(input.nowIso, coupon.id);
        if (updateResult.changes !== 1) {
          throw new CouponTotalLimitReachedError(coupon.code);
        }

        insertRedemptionStmt.run(
          input.orderId,
          coupon.id,
          input.userId,
          breakdown.discountCents,
          input.nowIso
        );
      }
    }

    return {
      orderId: input.orderId,
      userId: input.userId,
      orderTotal: fromScaledInt(input.originalTotalCents),
      discountApplied: fromScaledInt(computation.requestDiscountCents),
      totalOrderDiscount: fromScaledInt(computation.cumulativeDiscountCents),
      finalTotal: fromScaledInt(computation.finalTotalCents),
      appliedCoupons: computation.items.map((item) => ({
        code: item.code,
        type: item.type,
        value: item.value,
        discountApplied: item.discountApplied,
      })),
      redeemedAt: commit ? input.nowIso : null,
    };
  }
}
