const randomUUID = () => globalThis.crypto.randomUUID();

export type DevicePlatform = "windows" | "macos" | "linux" | "android" | "ios" | "web" | "unknown";

export type DeviceRecord = {
  id: string;
  organizationId: string;
  name: string;
  platform: DevicePlatform;
  appVersion: string;
  lastSeenAt: string;
  revokedAt: string | null;
  createdAt: string;
};

export type CreateDeviceRecordInput = {
  organizationId: string;
  name: string;
  platform: DevicePlatform;
  appVersion: string;
  now?: Date;
};

export function createDeviceRecord(input: CreateDeviceRecordInput): DeviceRecord {
  const timestamp = (input.now ?? new Date()).toISOString();

  return {
    id: randomUUID(),
    organizationId: input.organizationId,
    name: input.name,
    platform: input.platform,
    appVersion: input.appVersion,
    lastSeenAt: timestamp,
    revokedAt: null,
    createdAt: timestamp,
  };
}
