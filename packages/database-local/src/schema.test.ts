import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { localDatabaseSchema } from "./schema";

describe("local SQLite schema", () => {
  it("creates device, outbox and customer tables for offline-first persistence", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(localDatabaseSchema);

    db.prepare(`
      INSERT INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run("device-1", "org-1", "Balcao", "windows", "0.1.0", "2026-08-23T15:00:00.000Z", "2026-08-23T15:00:00.000Z");

    db.prepare(`
      INSERT INTO customers (
        id, organization_id, name, phone, version, sync_status, device_id, created_by_device_id, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "customer-1",
      "org-1",
      "Cliente Local",
      "11999999999",
      1,
      "PENDING",
      "device-1",
      "device-1",
      "2026-08-23T15:01:00.000Z",
      "2026-08-23T15:01:00.000Z",
    );

    db.prepare(`
      INSERT INTO sync_outbox (
        id, organization_id, device_id, event_type, entity_type, entity_id, operation, payload, created_at, status, attempts
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "event-1",
      "org-1",
      "device-1",
      "CustomerCreated",
      "Customer",
      "customer-1",
      "CREATE",
      JSON.stringify({ name: "Cliente Local" }),
      "2026-08-23T15:01:00.000Z",
      "PENDING",
      0,
    );

    const customer = db.prepare("SELECT organization_id, sync_status, device_id FROM customers WHERE id = ?").get("customer-1");
    const outbox = db.prepare("SELECT status, attempts FROM sync_outbox WHERE id = ?").get("event-1");

    expect(customer).toEqual({ organization_id: "org-1", sync_status: "PENDING", device_id: "device-1" });
    expect(outbox).toEqual({ status: "PENDING", attempts: 0 });
  });
});
