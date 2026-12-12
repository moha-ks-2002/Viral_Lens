import pg from "pg";
import { config } from "./config.js";
import { SCHEMA } from "./schema.js";

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });

export async function migrate(): Promise<void> {
  await pool.query(SCHEMA);
}

/** pgvector text literal, e.g. "[0.1,0.2]". Always passed as a bound parameter and cast with ::vector. */
export function toVector(v: number[]): string {
  return `[${v.join(",")}]`;
}
