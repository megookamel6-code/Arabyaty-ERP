import '../env.js';
import { readFile } from 'node:fs/promises';
import { pool } from './pool.js';
const client = await pool.connect();
try {
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const baseline = await client.query('SELECT 1 FROM schema_migrations WHERE name=$1', ['001_initial.sql']);
  if (!baseline.rowCount) {
    const existing = await client.query("SELECT to_regclass('public.users') AS users");
    if (existing.rows[0].users) await client.query('INSERT INTO schema_migrations(name) VALUES($1) ON CONFLICT DO NOTHING', ['001_initial.sql']);
    else {
      await client.query('BEGIN');
      await client.query(await readFile(new URL('../../migrations/001_initial.sql', import.meta.url), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)', ['001_initial.sql']);
      await client.query('COMMIT');
    }
  }
  for (const migration of ['002_orders_customers_products.sql','003_customer_portal_pricing.sql','004_pricing_audit.sql','005_customer_phone_and_price_snapshot.sql','006_distribution_operations.sql','007_distribution_vehicle_validity.sql','008_erp_foundation.sql','009_item_master.sql','010_item_category_cycle_guard.sql','011_item_weight_precision.sql','012_inventory_management.sql','013_inventory_adjustment_mode.sql','014_inventory_opening_balance_guard.sql','015_inventory_balance_delta_apply.sql','016_inventory_reversal_bucket.sql','017_inventory_transfer_reversal.sql']) {
    const applied = await client.query('SELECT 1 FROM schema_migrations WHERE name=$1', [migration]);
    if (!applied.rowCount) {
      await client.query('BEGIN');
      await client.query(await readFile(new URL(`../../migrations/${migration}`, import.meta.url), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [migration]);
      await client.query('COMMIT');
    }
  }
  console.log('Database migrations completed.');
} catch (error) { await client.query('ROLLBACK'); throw error; }
finally { client.release(); await pool.end(); }
