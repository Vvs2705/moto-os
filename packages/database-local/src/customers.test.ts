import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer, listLocalCustomers } from "./customers";
import { bindDeviceToOrganization } from "./devices";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  return { db, executor, deviceId };
}

describe("local customers repository", () => {
  it("persists the customer and its outbox event atomically", async () => {
    const { db, executor, deviceId } = await setup();

    const result = await createLocalCustomer(executor, { organizationId: "org-1", name: "Cliente Local", phone: "11999999999" }, { deviceId });

    const customers = await listLocalCustomers(executor, "org-1");
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({ id: result.customerId, name: "Cliente Local", phone: "11999999999", sync_status: "PENDING" });

    const outbox = db.prepare("SELECT id, event_type, entity_id, operation, status, payload FROM sync_outbox").all() as Record<string, unknown>[];
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ id: result.outboxEventId, event_type: "CustomerCreated", entity_id: result.customerId, operation: "CREATE", status: "PENDING" });
    expect(JSON.parse(outbox[0].payload as string)).toMatchObject({ name: "Cliente Local" });
  });

  it("does not leak customers across organizations", async () => {
    const { executor, deviceId } = await setup();
    await createLocalCustomer(executor, { organizationId: "org-1", name: "A" }, { deviceId });
    expect(await listLocalCustomers(executor, "org-2")).toEqual([]);
  });

  it("rolls back the customer when the outbox insert fails", async () => {
    const { db, executor, deviceId } = await setup();
    db.exec("DROP TABLE sync_outbox");

    await expect(createLocalCustomer(executor, { organizationId: "org-1", name: "X" }, { deviceId })).rejects.toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM customers").get()).toEqual({ n: 0 });
  });
});
