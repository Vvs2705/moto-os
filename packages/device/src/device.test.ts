import { describe, expect, it } from "vitest";
import { createDeviceRecord } from "./device";

describe("device identity", () => {
  it("creates a persistent device record for a local installation", () => {
    const now = new Date("2026-08-23T15:00:00.000Z");

    const device = createDeviceRecord({
      organizationId: "org-1",
      name: "Balcao Oficina",
      platform: "windows",
      appVersion: "0.1.0",
      now,
    });

    expect(device.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(device.organizationId).toBe("org-1");
    expect(device.name).toBe("Balcao Oficina");
    expect(device.platform).toBe("windows");
    expect(device.appVersion).toBe("0.1.0");
    expect(device.lastSeenAt).toBe("2026-08-23T15:00:00.000Z");
    expect(device.createdAt).toBe("2026-08-23T15:00:00.000Z");
    expect(device.revokedAt).toBeNull();
  });
});
