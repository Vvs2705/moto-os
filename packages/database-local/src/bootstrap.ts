import { localDatabaseSchema } from "./schema";

// Minimal async executor so the same bootstrap runs on node:sqlite (tests) and @tauri-apps/plugin-sql (desktop).
export type LocalDbExecutor = {
  execute(sql: string, params?: unknown[]): Promise<unknown>;
  select<T>(sql: string, params?: unknown[]): Promise<T[]>;
};

export async function initializeLocalDatabase(db: LocalDbExecutor) {
  await db.execute(localDatabaseSchema);
}

const DEVICE_ID_KEY = "device_id";

// device_id is created before any tenant binding; the `devices` row is inserted once the first online login assigns organization_id.
export async function ensureDeviceId(db: LocalDbExecutor): Promise<string> {
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [DEVICE_ID_KEY]);
  if (rows[0]) return rows[0].value;

  const deviceId = globalThis.crypto.randomUUID();
  await db.execute("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)", [
    DEVICE_ID_KEY,
    deviceId,
    new Date().toISOString(),
  ]);
  return deviceId;
}
