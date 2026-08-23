import type { DevicePlatform } from "../../device/src";
import type { LocalDbExecutor } from "./bootstrap";

export type BindDeviceInput = {
  deviceId: string;
  organizationId: string;
  name: string;
  platform: DevicePlatform;
  appVersion: string;
  now?: Date;
};

// Creates the tenant-bound `devices` row for this installation (idempotent); refreshes last_seen_at/app_version.
export async function bindDeviceToOrganization(db: LocalDbExecutor, input: BindDeviceInput) {
  const now = (input.now ?? new Date()).toISOString();
  await db.execute(
    `INSERT INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at, app_version = excluded.app_version`,
    [input.deviceId, input.organizationId, input.name, input.platform, input.appVersion, now, now],
  );
}
