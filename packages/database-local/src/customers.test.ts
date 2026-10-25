import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { applyRemoteChanges } from "./apply-remote";
import { anonymizeLocalCustomer, createLocalCustomer, listLocalCustomers } from "./customers";
import { registerLocalMedia } from "./media";
import { createLocalVehicle } from "./vehicles";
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

describe("anonimizar cliente (LGPD art. 18)", () => {
  async function comMoto() {
    const ctx = await setup();
    const { customerId } = await createLocalCustomer(ctx.executor, { organizationId: "org-1", name: "Ana Souza", document: "12345678909", phone: "11999998888", email: "ana@exemplo.com" }, { deviceId: ctx.deviceId });
    const { vehicleId } = await createLocalVehicle(ctx.executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG", plate: "ABC1D23", chassis: "9C2KC0810CR000001" }, { deviceId: ctx.deviceId });
    await registerLocalMedia(ctx.executor, { organizationId: "org-1", entityType: "Vehicle", entityId: vehicleId, category: "FOTO", localPath: "files/moto.jpg", mimeType: "image/jpeg", originalName: "ana-moto.jpg", sizeBytes: 10, userId: "u" }, { deviceId: ctx.deviceId });
    return { ...ctx, customerId, vehicleId };
  }
  const pii = (db: DatabaseSync, customerId: string) => ({
    customer: db.prepare("SELECT name, document, phone, email FROM customers WHERE id = ?").get(customerId),
    vehicle: db.prepare("SELECT plate, chassis FROM vehicles WHERE customer_id = ?").get(customerId),
    media: db.prepare("SELECT original_name, deleted_at IS NOT NULL AS removida FROM media").get(),
  });
  const anonimo = { customer: { name: "Cliente anonimizado", document: null, phone: null, email: null }, vehicle: { plate: null, chassis: null }, media: { original_name: "removido", removida: 1 } };

  it("zera cliente, placa/chassi e tira a foto da tela e da fila de upload, com evento na outbox", async () => {
    const { db, executor, deviceId, customerId } = await comMoto();
    await anonymizeLocalCustomer(executor, { organizationId: "org-1", customerId }, { deviceId });
    expect(pii(db, customerId)).toEqual(anonimo);
    const ev = db.prepare("SELECT event_type, payload FROM sync_outbox WHERE event_type = 'CustomerAnonymized'").get() as { payload: string };
    expect(JSON.parse(ev.payload)).toEqual({ id: customerId }); // o evento não carrega dado pessoal
  });

  it("CustomerAnonymized vindo de outro computador aplica o mesmo no SQLite local", async () => {
    const { db, executor, customerId, deviceId } = await comMoto();
    const r = await applyRemoteChanges(executor, "org-1", [{ sequence: 1, id: "e1", deviceId, eventType: "CustomerAnonymized", entityType: "Customer", entityId: customerId, operation: "UPDATE", payload: { id: customerId }, createdAt: "2026-10-25T12:00:00.000Z" }]);
    expect(r).toMatchObject({ applied: 1, conflicts: 0 });
    expect(pii(db, customerId)).toEqual(anonimo);
  });
});
