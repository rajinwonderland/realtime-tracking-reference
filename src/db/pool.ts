import pg from "pg";
import type { AppConfig } from "../config/env.js";

const { Pool } = pg;

export type DbPool = pg.Pool;

export function createPool(config: AppConfig): DbPool {
  return new Pool({
    connectionString: config.DATABASE_URL,
    max: config.APP_ENV === "prod" ? 20 : 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}
