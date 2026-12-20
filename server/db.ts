import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

let pool: Pool | null = null;
let poolSignature = '';
let dbReady = false;
let dbError: string | null = null;

function readEnvConfig() {
  const cfg: Record<string, string> = {};
  if (fs.existsSync('.env')) {
    const raw = fs.readFileSync('.env', 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const key = trimmed.slice(0, eq).trim();
        const val = trimmed.slice(eq + 1).trim();
        cfg[key] = val;
      }
    }
  }
  return {
    host: cfg.PGHOST || process.env.PGHOST || '',
    port: Number(cfg.PGPORT || process.env.PGPORT || 5432),
    database: cfg.PGDATABASE || process.env.PGDATABASE || '',
    user: cfg.PGUSER || process.env.PGUSER || '',
    password: cfg.PGPASSWORD || process.env.PGPASSWORD || '',
    ssl: (cfg.PGSSL || process.env.PGSSL) === 'true',
  };
}

export function isDbConfigured(): boolean {
  const c = readEnvConfig();
  return Boolean(c.host && c.database && c.user);
}

export function getDbStatus() {
  const c = readEnvConfig();
  return {
    configured: Boolean(c.host && c.database && c.user),
    connected: dbReady,
    host: c.host || null,
    database: c.database || null,
    user: c.user || null,
    error: dbError,
  };
}

export function getPool(): Pool | null {
  const c = readEnvConfig();
  if (!c.host || !c.database || !c.user) return null;
  const sig = `${c.host}:${c.port}/${c.database}@${c.user}`;
  if (!pool || poolSignature !== sig) {
    if (pool) {
      pool.end().catch(() => {});
    }
    poolSignature = sig;
    pool = new Pool({
      host: c.host,
      port: c.port,
      database: c.database,
      user: c.user,
      password: c.password,
      ssl: c.ssl ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
    });
    pool.on('error', (err) => {
      dbError = err.message;
      dbReady = false;
    });
  }
  return pool;
}

export async function initDatabase(): Promise<{ ok: boolean; error?: string }> {
  const p = getPool();
  if (!p) return { ok: false, error: 'PostgreSQL not configured in .env' };
  try {
    const schemaPath = path.resolve(process.cwd(), 'server', 'schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf-8');
    await p.query(sql);
    dbReady = true;
    dbError = null;
    return { ok: true };
  } catch (err) {
    dbReady = false;
    dbError = err instanceof Error ? err.message : String(err);
    return { ok: false, error: dbError };
  }
}
