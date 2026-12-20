import { initDatabase, getPool } from './db.ts';

async function main() {
  console.log('Connecting to PostgreSQL and applying server/schema.sql...');
  const res = await initDatabase();
  if (!res.ok) {
    console.error('Migration failed:', res.error);
    process.exit(1);
  }
  const pool = getPool()!;
  const tables = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
    ORDER BY table_name
  `);
  const triggers = await pool.query(`
    SELECT trigger_name, event_object_table
    FROM information_schema.triggers
    WHERE trigger_schema = 'public'
    ORDER BY event_object_table, trigger_name
  `);
  console.log('Tables created/verified:', tables.rows.map((r) => r.table_name).join(', '));
  console.log('Triggers active:', triggers.rows.map((r) => `${r.event_object_table}.${r.trigger_name}`).join(', '));
  await pool.end();
}

main();
