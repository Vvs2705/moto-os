import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { applyRemoteChanges, listLocalSyncConflicts } from "./apply-remote";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer, listLocalCustomers, updateLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalProduct, listLocalProducts, updateLocalProduct } from "./products";
import { createLocalVehicle, listLocalVehicles, updateLocalVehicle } from "./vehicles";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  return { db, executor, ctx: { deviceId } };
}

describe("offline updates with optimistic versioning", () => {
  it("updates a customer, bumps version, marks PENDING and queues CustomerUpdated with the patch", async () => {
    const { db, executor, ctx } = await setup();
    const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana", phone: "11" }, ctx);

    const result = await updateLocalCustomer(executor, { organizationId: "org-1", customerId, baseVersion: 1, patch: { phone: "22", notes: "vip" } }, ctx);

    const [row] = await listLocalCustomers(executor, "org-1");
    expect(row).toMatchObject({ phone: "22", notes: "vip", name: "Ana", version: 2, sync_status: "PENDING" });
    const outbox = db.prepare("SELECT event_type, operation, payload FROM sync_outbox WHERE id = ?").get(result.outboxEventId) as { event_type: string; operation: string; payload: string };
    expect(outbox).toMatchObject({ event_type: "CustomerUpdated", operation: "UPDATE" });
    expect(JSON.parse(outbox.payload)).toMatchObject({ id: customerId, baseVersion: 1, resultVersion: 2, patch: { phone: "22", notes: "vip" } });
  });

  it("rejects a stale baseVersion without side effects", async () => {
    const { db, executor, ctx } = await setup();
    const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, ctx);
    await updateLocalCustomer(executor, { organizationId: "org-1", customerId, baseVersion: 1, patch: { phone: "22" } }, ctx);

    await expect(updateLocalCustomer(executor, { organizationId: "org-1", customerId, baseVersion: 1, patch: { phone: "33" } }, ctx)).rejects.toThrow(/vers/i);
    expect((await listLocalCustomers(executor, "org-1"))[0]).toMatchObject({ phone: "22", version: 2 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'CustomerUpdated'").get()).toEqual({ n: 1 });
  });

  it("updates vehicles and products the same way and refuses empty or unknown fields", async () => {
    const { executor, ctx } = await setup();
    const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, ctx);
    const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG" }, ctx);
    const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "A", name: "Peca", costCents: 100, priceCents: 200 }, ctx);

    await updateLocalVehicle(executor, { organizationId: "org-1", vehicleId, baseVersion: 1, patch: { currentKm: 999, color: "preta" } }, ctx);
    expect((await listLocalVehicles(executor, "org-1"))[0]).toMatchObject({ current_km: 999, color: "preta", sync_status: "PENDING" });

    await updateLocalProduct(executor, { organizationId: "org-1", productId, baseVersion: 1, patch: { priceCents: 2_500, location: "A1" } }, ctx);
    expect((await listLocalProducts(executor, "org-1"))[0]).toMatchObject({ price_cents: 2_500, location: "A1" });

    await expect(updateLocalCustomer(executor, { organizationId: "org-1", customerId, baseVersion: 1, patch: {} }, ctx)).rejects.toThrow(/campo/i);
    await expect(updateLocalProduct(executor, { organizationId: "org-1", productId, baseVersion: 2, patch: { priceCents: 10.5 } }, ctx)).rejects.toThrow(/Preço inválido/);
  });
});

describe("applying remote updates", () => {
  it("applies a pulled patch when versions line up and records a conflict when they do not", async () => {
    const a = await setup();
    const b = await setup();
    const { customerId } = await createLocalCustomer(a.executor, { organizationId: "org-1", name: "Ana", phone: "11" }, a.ctx);
    const createEvent = a.db.prepare("SELECT id, device_id, event_type, entity_type, entity_id, operation, payload, created_at FROM sync_outbox").get() as Record<string, string>;
    await updateLocalCustomer(a.executor, { organizationId: "org-1", customerId, baseVersion: 1, patch: { phone: "22" } }, a.ctx);
    const updateEvent = a.db.prepare("SELECT id, device_id, event_type, entity_type, entity_id, operation, payload, created_at FROM sync_outbox WHERE event_type = 'CustomerUpdated'").get() as Record<string, string>;
    const asChange = (row: Record<string, string>, sequence: number) => ({ sequence, id: row.id, deviceId: row.device_id, eventType: row.event_type, entityType: row.entity_type, entityId: row.entity_id, operation: row.operation, payload: JSON.parse(row.payload), createdAt: row.created_at });

    const ok = await applyRemoteChanges(b.executor, "org-1", [asChange(createEvent, 1), asChange(updateEvent, 2)]);
    expect(ok).toMatchObject({ applied: 2, conflicts: 0 });
    expect((await listLocalCustomers(b.executor, "org-1"))[0]).toMatchObject({ phone: "22", version: 2, sync_status: "SYNCED" });

    // local pending edit on B, then a remote patch based on an older version arrives
    await updateLocalCustomer(b.executor, { organizationId: "org-1", customerId, baseVersion: 2, patch: { phone: "33" } }, b.ctx);
    await updateLocalCustomer(a.executor, { organizationId: "org-1", customerId, baseVersion: 2, patch: { phone: "44" } }, a.ctx);
    const conflicting = a.db.prepare("SELECT id, device_id, event_type, entity_type, entity_id, operation, payload, created_at FROM sync_outbox WHERE payload LIKE '%\"44\"%'").get() as Record<string, string>;

    const bad = await applyRemoteChanges(b.executor, "org-1", [asChange(conflicting, 3)]);
    expect(bad).toMatchObject({ applied: 0, conflicts: 1 });
    expect((await listLocalCustomers(b.executor, "org-1"))[0]).toMatchObject({ phone: "33", version: 3 });
    expect((await listLocalSyncConflicts(b.executor, "org-1"))[0]).toMatchObject({ event_type: "CustomerUpdated", entity_id: customerId });
  });
});
