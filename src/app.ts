import Database from 'better-sqlite3';
import Fastify, { FastifyInstance } from 'fastify';
import { createDatabase } from './db/database.js';
import { AppError } from './domain/errors.js';
import { CouponRepository } from './repositories/coupon-repository.js';
import { registerCouponRoutes } from './routes/coupons.js';
import { Clock, CouponService } from './services/coupon-service.js';

export interface BuildAppOptions {
  dbPath?: string;
  db?: Database.Database;
  clock?: Clock;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const ownsDb = options.db === undefined;
  const db = options.db ?? createDatabase(options.dbPath ?? './data/coupons.db');

  const app = Fastify({
    logger: options.logger ?? false,
  });

  const repository = new CouponRepository(db);
  const service = new CouponService(repository, options.clock);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      });
    }

    if (
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof (error as { statusCode?: unknown }).statusCode === 'number' &&
      (error as { statusCode: number }).statusCode < 500
    ) {
      const statusCode = (error as { statusCode: number }).statusCode;
      const message =
        'message' in error && typeof (error as { message?: unknown }).message === 'string'
          ? (error as { message: string }).message
          : 'Bad request';
      return reply.status(statusCode).send({
        error: {
          code: 'BAD_REQUEST',
          message,
        },
      });
    }

    request.log.error(error);
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
      },
    });
  });

  app.get('/health', async () => {
    db.prepare('SELECT 1').get();
    return { status: 'ok' };
  });

  await registerCouponRoutes(app, service);

  if (ownsDb) {
    app.addHook('onClose', async () => {
      db.close();
    });
  }

  return app;
}
