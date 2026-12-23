import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { getEnv } from '@/lib/env';

declare global {
  // eslint-disable-next-line no-var
  var __amogePgPool: Pool | undefined;
}

function createPool(): Pool {
  const env = getEnv();
  return new Pool({
    connectionString: env.DATABASE_URL,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export const pool: Pool = globalThis.__amogePgPool ?? createPool();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__amogePgPool = pool;
}

export const db = drizzle(pool, { schema });
export type Database = typeof db;
