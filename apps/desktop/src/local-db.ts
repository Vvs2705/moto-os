import Database from "@tauri-apps/plugin-sql";
import { ensureDeviceId, initializeLocalDatabase, type LocalDbExecutor } from "../../../packages/database-local/src";

// Stored under the Tauri app config dir (Windows: %APPDATA%\br.com.caiomotos.desktop\oficina.db).
export const LOCAL_DB_URL = "sqlite:oficina.db";

export async function openLocalDb(): Promise<{ db: LocalDbExecutor; deviceId: string }> {
  const sql = await Database.load(LOCAL_DB_URL);
  const db: LocalDbExecutor = {
    execute: (query, params) => sql.execute(query, params),
    select: (query, params) => sql.select(query, params),
  };
  await initializeLocalDatabase(db);
  const deviceId = await ensureDeviceId(db);
  return { db, deviceId };
}
