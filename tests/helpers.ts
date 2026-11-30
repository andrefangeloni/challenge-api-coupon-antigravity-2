import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

export interface TestClock {
  now: () => Date;
  set: (iso: string) => void;
  advanceMs: (ms: number) => void;
}

export function createTestClock(initialIso = '2026-11-29T12:00:00.000Z'): TestClock {
  let currentMs = Date.parse(initialIso);
  return {
    now: () => new Date(currentMs),
    set: (iso: string) => {
      currentMs = Date.parse(iso);
    },
    advanceMs: (ms: number) => {
      currentMs += ms;
    },
  };
}

export interface TestContext {
  app: FastifyInstance;
  dbPath: string;
  tempDir: string;
  clock: TestClock;
  cleanup: () => Promise<void>;
}

export async function createTestContext(initialIso?: string): Promise<TestContext> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discount-coupon-api-'));
  const dbPath = path.join(tempDir, 'test.db');
  const clock = createTestClock(initialIso);
  const app = await buildApp({ dbPath, clock: clock.now });

  return {
    app,
    dbPath,
    tempDir,
    clock,
    cleanup: async () => {
      await app.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}
