import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { ensureDeviceId, initializeLocalDatabase, type LocalDbExecutor } from "../../../packages/database-local/src";

// Stored under the Tauri app config dir (Windows: %APPDATA%\br.com.caiomotos.desktop\oficina.db).
export const LOCAL_DB_URL = "sqlite:oficina.db";
export const APP_VERSION = "0.1.0";
export const DEFAULT_API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";

export type LocalBoot = { db: LocalDbExecutor; deviceId: string };

export async function openLocalDb(): Promise<LocalBoot> {
  const sql = await Database.load(LOCAL_DB_URL);
  const db: LocalDbExecutor = {
    execute: (query, params) => sql.execute(query, params),
    select: (query, params) => sql.select(query, params),
    transaction: (statements) => invoke("sql_transaction", { db: LOCAL_DB_URL, statements }),
  };
  await initializeLocalDatabase(db);
  const deviceId = await ensureDeviceId(db);
  return { db, deviceId };
}
