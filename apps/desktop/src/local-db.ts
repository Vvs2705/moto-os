import Database from "@tauri-apps/plugin-sql";
import {
  bindDeviceToOrganization,
  ensureDeviceId,
  initializeLocalDatabase,
  type LocalDbExecutor,
} from "../../../packages/database-local/src";

// Stored under the Tauri app config dir (Windows: %APPDATA%\br.com.caiomotos.desktop\oficina.db).
export const LOCAL_DB_URL = "sqlite:oficina.db";
export const APP_VERSION = "0.1.0";

export type LocalSession = { db: LocalDbExecutor; deviceId: string; organizationId: string | null };

export async function openLocalDb(): Promise<LocalSession> {
  const sql = await Database.load(LOCAL_DB_URL);
  const db: LocalDbExecutor = {
    execute: (query, params) => sql.execute(query, params),
    select: (query, params) => sql.select(query, params),
  };
  await initializeLocalDatabase(db);
  const deviceId = await ensureDeviceId(db);
  const rows = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = 'organization_id'");
  const organizationId = rows[0]?.value ?? null;
  if (organizationId) await bindDeviceToOrganization(db, { deviceId, organizationId, name: deviceName(), platform: "windows", appVersion: APP_VERSION });
  return { db, deviceId, organizationId };
}

// Provisional tenant binding until online login exists: the organization id is typed once and kept in app_settings.
export async function bindOrganization(session: LocalSession, organizationId: string): Promise<LocalSession> {
  const now = new Date().toISOString();
  await session.db.execute(
    "INSERT INTO app_settings (key, value, updated_at) VALUES ('organization_id', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    [organizationId, now],
  );
  await bindDeviceToOrganization(session.db, { deviceId: session.deviceId, organizationId, name: deviceName(), platform: "windows", appVersion: APP_VERSION });
  return { ...session, organizationId };
}

function deviceName() {
  return `Desktop ${navigator.platform || "Windows"}`;
}
