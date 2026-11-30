import crypto from 'node:crypto';
import { CouponDTO, CouponType, normalizeCouponCode, toCouponDTO } from '../domain/coupon.js';
import { CouponNotFoundError, ValidationError } from '../domain/errors.js';
import { toScaledInt } from '../domain/money.js';
import {
  CouponRepository,
  OrderSummary,
  RedemptionExecutionOutput,
} from '../repositories/coupon-repository.js';

export type Clock = () => Date;

export interface CreateCouponParams {
  code: string;
  type: CouponType;
  value: number;
  startsAt?: string | null;
  expiresAt: string;
  maxUsesTotal: number;
  maxUsesPerUser: number;
  isActive?: boolean;
}

export interface RedeemCouponsParams {
  orderId?: string;
  userId: string;
  orderTotal: number;
  couponCodes: string[];
}

export class CouponService {
  private readonly repository: CouponRepository;
  private readonly clock: Clock;

  constructor(repository: CouponRepository, clock: Clock = () => new Date()) {
    this.repository = repository;
    this.clock = clock;
  }

  createCoupon(params: CreateCouponParams): CouponDTO {
    const normalizedCode = normalizeCouponCode(params.code);
    const expiresAtDate = new Date(params.expiresAt);
    const startsAtIso =
      params.startsAt !== undefined && params.startsAt !== null
        ? new Date(params.startsAt).toISOString()
        : null;
    const expiresAtIso = expiresAtDate.toISOString();

    if (startsAtIso !== null && Date.parse(startsAtIso) >= Date.parse(expiresAtIso)) {
      throw new ValidationError('startsAt must be strictly earlier than expiresAt');
    }

    if (params.type === 'percentage' && params.value > 100) {
      throw new ValidationError('Percentage coupon value cannot exceed 100');
    }

    const nowIso = this.clock().toISOString();
    const record = this.repository.createCoupon({
      code: normalizedCode,
      type: params.type,
      valueScaled: toScaledInt(params.value),
      startsAt: startsAtIso,
      expiresAt: expiresAtIso,
      maxUsesTotal: params.maxUsesTotal,
      maxUsesPerUser: params.maxUsesPerUser,
      isActive: params.isActive ?? true,
      nowIso,
    });

    return toCouponDTO(record);
  }

  listCoupons(filter?: { active?: boolean }): CouponDTO[] {
    return this.repository.listCoupons(filter).map(toCouponDTO);
  }

  getCouponByCode(code: string): CouponDTO {
    const normalized = normalizeCouponCode(code);
    const record = this.repository.getCouponByCode(normalized);
    if (!record) {
      throw new CouponNotFoundError(normalized);
    }
    return toCouponDTO(record);
  }

  updateCouponStatus(code: string, isActive: boolean): CouponDTO {
    const nowIso = this.clock().toISOString();
    return toCouponDTO(this.repository.updateCouponStatus(code, isActive, nowIso));
  }

  getOrderSummary(orderId: string): OrderSummary {
    return this.repository.getOrderSummary(orderId);
  }

  previewCoupons(params: RedeemCouponsParams): RedemptionExecutionOutput {
    const nowIso = this.clock().toISOString();
    return this.repository.previewRedemption({
      orderId: params.orderId ? params.orderId.trim() : null,
      userId: params.userId.trim(),
      originalTotalCents: toScaledInt(params.orderTotal),
      couponCodes: params.couponCodes,
      nowIso,
    });
  }

  redeemCoupons(params: RedeemCouponsParams): RedemptionExecutionOutput {
    const nowIso = this.clock().toISOString();
    const orderId = params.orderId ? params.orderId.trim() : crypto.randomUUID();
    return this.repository.redeemCoupons({
      orderId,
      userId: params.userId.trim(),
      originalTotalCents: toScaledInt(params.orderTotal),
      couponCodes: params.couponCodes,
      nowIso,
    });
  }
}
