import { localMigrations } from "./migrations";

// Minimal async executor so the same bootstrap runs on node:sqlite (tests) and @tauri-apps/plugin-sql (desktop).
export type LocalDbExecutor = {
  execute(sql: string, params?: unknown[]): Promise<unknown>;
  select<T>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs the statements atomically on ONE connection. Required for pool-backed executors. */
  transaction?(statements: Array<{ sql: string; params: Array<string | number | null> }>): Promise<void>;
};

export async function initializeLocalDatabase(db: LocalDbExecutor) {
  await db.execute(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    (await db.select<{ version: number }>("SELECT version FROM schema_migrations")).map((r) => r.version),
  );

  for (const migration of localMigrations) {
    if (applied.has(migration.version)) continue;
    await db.execute(migration.sql);
    await db.execute("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", [
      migration.version,
      migration.name,
      new Date().toISOString(),
    ]);
  }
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
