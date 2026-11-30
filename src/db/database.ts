import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('percentage', 'fixed')),
  value_scaled INTEGER NOT NULL CHECK (value_scaled > 0),
  starts_at TEXT NULL,
  expires_at TEXT NOT NULL,
  max_uses_total INTEGER NOT NULL CHECK (max_uses_total >= 1),
  max_uses_per_user INTEGER NOT NULL CHECK (max_uses_per_user >= 1),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses_total),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  original_total_cents INTEGER NOT NULL CHECK (original_total_cents >= 0),
  total_discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_discount_cents >= 0 AND total_discount_cents <= original_total_cents),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  discount_cents INTEGER NOT NULL CHECK (discount_cents >= 0),
  redeemed_at TEXT NOT NULL,
  UNIQUE (order_id, coupon_id)
);

CREATE INDEX IF NOT EXISTS idx_redemptions_coupon_user
  ON coupon_redemptions(coupon_id, user_id);

CREATE INDEX IF NOT EXISTS idx_redemptions_order
  ON coupon_redemptions(order_id);
`;

/**
 * Opens a SQLite connection configured for concurrency-safe transactions and applies the schema.
 */
export function createDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');

  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }

  db.exec(SCHEMA_SQL);
  return db;
}
