export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class DuplicateCouponInRequestError extends AppError {
  constructor(code: string) {
    super(400, 'DUPLICATE_COUPON_IN_REQUEST', `Coupon "${code}" appears more than once in the request`);
  }
}

export class CouponNotFoundError extends AppError {
  constructor(code: string) {
    super(404, 'COUPON_NOT_FOUND', `Coupon "${code}" was not found`);
  }
}

export class OrderNotFoundError extends AppError {
  constructor(orderId: string) {
    super(404, 'ORDER_NOT_FOUND', `Order "${orderId}" was not found`);
  }
}

export class CouponCodeExistsError extends AppError {
  constructor(code: string) {
    super(409, 'COUPON_CODE_ALREADY_EXISTS', `Coupon with code "${code}" already exists`);
  }
}

export class CouponTotalLimitReachedError extends AppError {
  constructor(code: string) {
    super(409, 'COUPON_TOTAL_LIMIT_REACHED', `Coupon "${code}" has reached its total usage limit`);
  }
}

export class CouponUserLimitReachedError extends AppError {
  constructor(code: string, userId: string) {
    super(
      409,
      'COUPON_USER_LIMIT_REACHED',
      `User "${userId}" has reached the usage limit for coupon "${code}"`
    );
  }
}

export class PercentageCombinationError extends AppError {
  constructor() {
    super(
      409,
      'PERCENTAGE_COUPON_COMBINATION_NOT_ALLOWED',
      'Cannot combine more than one percentage coupon on the same order'
    );
  }
}

export class CouponAlreadyAppliedToOrderError extends AppError {
  constructor(code: string, orderId: string) {
    super(
      409,
      'COUPON_ALREADY_APPLIED_TO_ORDER',
      `Coupon "${code}" has already been applied to order "${orderId}"`
    );
  }
}

export class OrderMismatchError extends AppError {
  constructor(orderId: string) {
    super(
      409,
      'ORDER_MISMATCH',
      `Order "${orderId}" already exists with a different userId or orderTotal`
    );
  }
}

export class CouponInactiveError extends AppError {
  constructor(code: string) {
    super(422, 'COUPON_INACTIVE', `Coupon "${code}" is inactive`);
  }
}

export class CouponNotStartedError extends AppError {
  constructor(code: string, startsAt: string) {
    super(422, 'COUPON_NOT_STARTED', `Coupon "${code}" is not valid until ${startsAt}`);
  }
}

export class CouponExpiredError extends AppError {
  constructor(code: string, expiresAt: string) {
    super(422, 'COUPON_EXPIRED', `Coupon "${code}" expired at ${expiresAt}`);
  }
}
