import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ValidationError } from '../domain/errors.js';
import { hasAtMostTwoDecimals } from '../domain/money.js';
import { CouponService } from '../services/coupon-service.js';

const COUPON_CODE_REGEX = /^[A-Za-z0-9_-]{2,64}$/;

const moneySchema = z
  .number()
  .finite()
  .refine(hasAtMostTwoDecimals, 'Must have at most 2 decimal places');

const createCouponBodySchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(
        COUPON_CODE_REGEX,
        'Coupon code must be 2-64 characters using letters, numbers, hyphens, or underscores'
      ),
    type: z.enum(['percentage', 'fixed']),
    value: moneySchema.refine((v) => v > 0, 'Value must be greater than 0'),
    startsAt: z.iso.datetime({ offset: true }).nullable().optional(),
    expiresAt: z.iso.datetime({ offset: true }),
    maxUsesTotal: z.number().int().min(1),
    maxUsesPerUser: z.number().int().min(1),
    isActive: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'percentage' && data.value > 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'Percentage coupon value cannot exceed 100',
      });
    }
    if (data.startsAt && Date.parse(data.startsAt) >= Date.parse(data.expiresAt)) {
      ctx.addIssue({
        code: 'custom',
        path: ['startsAt'],
        message: 'startsAt must be strictly earlier than expiresAt',
      });
    }
  });

const updateCouponStatusBodySchema = z.object({
  isActive: z.boolean(),
});

const listCouponsQuerySchema = z.object({
  active: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === 'true')),
});

const redeemBodySchema = z.object({
  orderId: z.string().trim().min(1).max(128).optional(),
  userId: z.string().trim().min(1).max(128),
  orderTotal: moneySchema.refine((v) => v >= 0, 'orderTotal cannot be negative'),
  couponCodes: z
    .array(
      z
        .string()
        .trim()
        .regex(
          COUPON_CODE_REGEX,
          'Each coupon code must be 2-64 characters using letters, numbers, hyphens, or underscores'
        )
    )
    .min(1)
    .max(20),
});

function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(
      'Invalid request payload',
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }))
    );
  }
  return result.data;
}

export async function registerCouponRoutes(
  app: FastifyInstance,
  couponService: CouponService
): Promise<void> {
  app.post('/coupons', async (request, reply) => {
    const body = parseOrThrow(createCouponBodySchema, request.body);
    const coupon = couponService.createCoupon(body);
    return reply.status(201).send(coupon);
  });

  app.get('/coupons', async (request) => {
    const query = parseOrThrow(listCouponsQuerySchema, request.query ?? {});
    const coupons = couponService.listCoupons(
      query.active !== undefined ? { active: query.active } : undefined
    );
    return { coupons };
  });

  app.get('/coupons/:code', async (request) => {
    const params = parseOrThrow(
      z.object({ code: z.string().trim().min(1) }),
      request.params
    );
    return couponService.getCouponByCode(params.code);
  });

  app.patch('/coupons/:code', async (request) => {
    const params = parseOrThrow(
      z.object({ code: z.string().trim().min(1) }),
      request.params
    );
    const body = parseOrThrow(updateCouponStatusBodySchema, request.body);
    return couponService.updateCouponStatus(params.code, body.isActive);
  });

  app.post('/coupons/preview', async (request) => {
    const body = parseOrThrow(redeemBodySchema, request.body);
    return couponService.previewCoupons(body);
  });

  app.post('/coupons/redeem', async (request) => {
    const body = parseOrThrow(redeemBodySchema, request.body);
    return couponService.redeemCoupons(body);
  });

  app.get('/orders/:orderId', async (request) => {
    const params = parseOrThrow(
      z.object({ orderId: z.string().trim().min(1) }),
      request.params
    );
    return couponService.getOrderSummary(params.orderId);
  });
}
