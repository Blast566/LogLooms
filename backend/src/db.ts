import { Pool } from 'pg';

export const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
    })
  : new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER || 'logloom_user',
      password: process.env.DB_PASSWORD || 'logloom_password',
      database: process.env.DB_NAME || 'logloom_db',
    });

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err);
});
