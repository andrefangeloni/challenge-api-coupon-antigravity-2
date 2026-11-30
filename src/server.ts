import path from 'node:path';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const dbPath = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/coupons.db');

  const app = await buildApp({
    dbPath,
    logger: true,
  });

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port, host });
  } catch (err) {
    app.log.error(err);
    await app.close();
    process.exit(1);
  }
}

void start();
