import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 16,
      idleTimeoutMillis: 60_000,
      connectionTimeoutMillis: 20_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });

    global._postgresPool.on('error', (err: NodeJS.ErrnoException & { code?: string }) => {
      const msg = err?.message || String(err);
      const code = err?.code || '';
      const isTransientIdleClose =
        msg.includes('Connection terminated unexpectedly') ||
        msg.includes('Client has encountered a connection error') ||
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT' ||
        code === 'EPIPE' ||
        code === '57P01' ||
        code === '57P02' ||
        code === '57P03' ||
        code === '08006' ||
        code === '08003';

      if (isTransientIdleClose) {
        // Cloud SQL scale-to-zero / idle proxy disconnect: pg.Pool automatically discards the idle client and reconnects on next query.
        console.info(`SQL idle pool client closed (${code || msg}); will reconnect automatically.`);
        return;
      }

      console.error(`SQL pool error (${code || 'unknown'}): ${msg}`);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export async function closePool(): Promise<void> {
  if (global._postgresPool) {
    const active = global._postgresPool;
    global._postgresPool = undefined;
    await active.end();
  }
}

export const db = drizzle(pool, { schema });
export type AppDatabase = typeof db;
