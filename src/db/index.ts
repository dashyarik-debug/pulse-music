import { databaseConnection } from './connection';
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = databaseConnection(process.env.DATABASE_URL, process.env.SUPABASE_SESSION_POOLER, process.env.SUPABASE_SESSION_USER);

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
    max: 3,
    connectionTimeoutMillis: 2200,
    idleTimeoutMillis: 10000,
    query_timeout: 3500,
    allowExitOnIdle: true,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
