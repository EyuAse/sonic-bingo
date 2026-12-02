import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { pool, checkDbConnection } from '../db.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function applyAviatorSchema() {
  const hostMatch = (process.env.DATABASE_URL || '').match(/@([^/]+)/);
  console.log(`🚀 [Aviator Migration] Target Neon host: ${hostMatch ? hostMatch[1] : 'unknown'}`);

  const health = await checkDbConnection();
  if (!health.connected) {
    console.error('❌ [Aviator Migration] DB connection failed:', health.error);
    process.exit(1);
  }
  console.log(`✅ [Aviator Migration] Connected to Neon DB. Latency: ${health.latencyMs}ms`);

  const sqlPath = path.join(__dirname, '../db/migrations/20261203_aviator_schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf-8');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    console.log('📄 [Aviator Migration] Executing 100% additive DDL (aviator_rounds, aviator_bets, game_feature_flags)...');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('🎉 [Aviator Migration] Success! aviator_rounds, aviator_bets, and aviator feature flag are ready.');
  } catch (err: any) {
    await client.query('ROLLBACK');
    console.error('❌ [Aviator Migration Error]:', err?.message || err);
    process.exit(1);
  } finally {
    client.release();
  }
}

applyAviatorSchema()
  .then(async () => {
    await pool.end();
    console.log('🏁 [Aviator Migration] Done.');
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ [Aviator Migration Fatal]:', err);
    await pool.end().catch(() => {});
    process.exit(1);
  });
