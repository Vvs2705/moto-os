import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { applyRemoteChanges, listLocalSyncConflicts, pullRemoteChanges, type RemoteChange } from "./apply-remote";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { listPendingOutbox } from "./outbox";
import { createLocalProduct } from "./products";
import { approveLocalQuote, createLocalQuote } from "./quotes";
import { createLocalPartSale, listLocalPartSaleItems } from "./sales";
import { createLocalStockMovement, getLocalStockAvailability } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, createLocalWorkOrder, getLocalWorkOrder, listLocalWorkOrderHistory, updateLocalWorkOrderNotes } from "./work-orders";

async function device(name: string) {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name, platform: "windows", appVersion: "0.1.0" });
  return { db, executor, deviceId, ctx: { deviceId } };
}

// Turns device A's outbox into what the server would return from /pull for device B.
async function outboxAsRemote(a: Awaited<ReturnType<typeof device>>, fromSequence = 1): Promise<RemoteChange[]> {
  const events = await listPendingOutbox(a.executor, "org-1", new Date(), 1000);
  return events.map((e, i) => ({ sequence: fromSequence + i, id: e.id, deviceId: e.deviceId, eventType: e.eventType, entityType: e.entityType, entityId: e.entityId, operation: e.operation, payload: e.payload, createdAt: e.createdAt }));
}

describe("applying remote changes locally", () => {
  it("replays another device's events into the local database as SYNCED rows without new outbox entries", async () => {
    const a = await device("A");
    const b = await device("B");
    const customer = await createLocalCustomer(a.executor, { organizationId: "org-1", name: "Cliente A" }, a.ctx);
    const vehicle = await createLocalVehicle(a.executor, { organizationId: "org-1", customerId: customer.customerId, brand: "Honda", model: "Biz", currentKm: 10 }, a.ctx);
    const product = await createLocalProduct(a.executor, { organizationId: "org-1", sku: "P1", name: "Peca", costCents: 100, priceCents: 200 }, a.ctx);
    const quote = await createLocalQuote(a.executor, { organizationId: "org-1", customerId: customer.customerId, vehicleId: vehicle.vehicleId, userId: "u", items: [{ type: "PART", description: "Peca", productId: product.productId, quantityThousandths: 1000, unitPriceCents: 200 }] }, a.ctx);
    const approval = await approveLocalQuote(a.executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, a.ctx);
    await changeLocalWorkOrderStatus(a.executor, { organizationId: "org-1", workOrderId: approval.workOrderId, to: "IN_PROGRESS", userId: "u" }, a.ctx);

    const changes = await outboxAsRemote(a);
    const result = await applyRemoteChanges(b.executor, "org-1", changes);
    expect(result).toMatchObject({ applied: changes.length, conflicts: 0, skipped: 0 });

    expect(b.db.prepare("SELECT name, sync_status FROM customers").all()).toEqual([{ name: "Cliente A", sync_status: "SYNCED" }]);
    expect(await getLocalWorkOrder(b.executor, "org-1", approval.workOrderId)).toMatchObject({ status: "IN_PROGRESS", quote_id: quote.quoteId, sync_status: "SYNCED" });
    expect((await listLocalWorkOrderHistory(b.executor, "org-1", approval.workOrderId)).map((h) => h.to_status)).toEqual(["APPROVED", "IN_PROGRESS"]);
    expect(await getLocalStockAvailability(b.executor, "org-1", product.productId)).toMatchObject([{ reserved: 1000 }]);
    expect(b.db.prepare("SELECT COUNT(*) AS n FROM sync_outbox").get()).toEqual({ n: 0 });

    // replay is idempotent
    expect(await applyRemoteChanges(b.executor, "org-1", changes)).toMatchObject({ applied: 0, skipped: changes.length, conflicts: 0 });
  });

  it("aplica a anotação e o mecânico responsável vindos da outra bancada", async () => {
    const a = await device("A");
    const b = await device("B");
    const customer = await createLocalCustomer(a.executor, { organizationId: "org-1", name: "C" }, a.ctx);
    const vehicle = await createLocalVehicle(a.executor, { organizationId: "org-1", customerId: customer.customerId, brand: "H", model: "CG" }, a.ctx);
    const { workOrderId } = await createLocalWorkOrder(a.executor, { organizationId: "org-1", customerId: customer.customerId, vehicleId: vehicle.vehicleId, entryKm: 10, userId: "u" }, a.ctx);
    await applyRemoteChanges(b.executor, "org-1", await outboxAsRemote(a));
    a.db.exec("DELETE FROM sync_outbox");

    await updateLocalWorkOrderNotes(a.executor, { organizationId: "org-1", workOrderId, baseVersion: 1, userId: "u", mechanicNotes: "Rolamento com folga", mechanicName: "Caio" }, a.ctx);
    const result = await applyRemoteChanges(b.executor, "org-1", await outboxAsRemote(a, 200));

    expect(result).toMatchObject({ applied: 1, conflicts: 0, unsupported: 0 });
    expect(await getLocalWorkOrder(b.executor, "org-1", workOrderId)).toMatchObject({ mechanic_notes: "Rolamento com folga", mechanic_name: "Caio", version: 2, sync_status: "SYNCED" });
    expect(await listLocalSyncConflicts(b.executor, "org-1")).toEqual([]);
  });

  it("observação: troca de status vinda antes não vira conflito; texto mexido nos dois lados vira", async () => {
    const a = await device("A");
    const b = await device("B");
    const c = await device("C");
    const customer = await createLocalCustomer(a.executor, { organizationId: "org-1", name: "C" }, a.ctx);
    const vehicle = await createLocalVehicle(a.executor, { organizationId: "org-1", customerId: customer.customerId, brand: "H", model: "CG" }, a.ctx);
    const { workOrderId } = await createLocalWorkOrder(a.executor, { organizationId: "org-1", customerId: customer.customerId, vehicleId: vehicle.vehicleId, entryKm: 10, userId: "u" }, a.ctx);
    const created = await outboxAsRemote(a);
    await applyRemoteChanges(b.executor, "org-1", created);
    await applyRemoteChanges(c.executor, "org-1", created);
    a.db.exec("DELETE FROM sync_outbox");

    // B troca o status e C (que já recebeu) fica uma versão à frente de A
    await changeLocalWorkOrderStatus(b.executor, { organizationId: "org-1", workOrderId, to: "DIAGNOSIS", userId: "b" }, b.ctx);
    await applyRemoteChanges(c.executor, "org-1", await outboxAsRemote(b, 50));
    // A escreve a observação partindo da versão 1; antes isso dava "Versão local 2 difere da base remota 1" em C
    await updateLocalWorkOrderNotes(a.executor, { organizationId: "org-1", workOrderId, baseVersion: 1, userId: "u", mechanicNotes: "Folga no rolamento", mechanicName: "Caio" }, a.ctx);
    const notesFromA = await outboxAsRemote(a, 100);
    expect(await applyRemoteChanges(c.executor, "org-1", notesFromA)).toMatchObject({ applied: 1, conflicts: 0 });
    expect(await getLocalWorkOrder(c.executor, "org-1", workOrderId)).toMatchObject({ status: "DIAGNOSIS", mechanic_notes: "Folga no rolamento", version: 3 });

    // B escreveu outra observação sem ter recebido a de A: aí é conflito, e o texto local fica
    b.db.exec("DELETE FROM sync_outbox");
    await updateLocalWorkOrderNotes(b.executor, { organizationId: "org-1", workOrderId, baseVersion: 2, userId: "b", mechanicNotes: "Trocar pastilha", mechanicName: "Zé" }, b.ctx);
    expect(await applyRemoteChanges(b.executor, "org-1", notesFromA)).toMatchObject({ applied: 0, conflicts: 1 });
    expect(await getLocalWorkOrder(b.executor, "org-1", workOrderId)).toMatchObject({ mechanic_notes: "Trocar pastilha" });
  });

  it("records a conflict instead of overwriting when a status change does not match the local state", async () => {
    const a = await device("A");
    const b = await device("B");
    const customer = await createLocalCustomer(a.executor, { organizationId: "org-1", name: "C" }, a.ctx);
    const vehicle = await createLocalVehicle(a.executor, { organizationId: "org-1", customerId: customer.customerId, brand: "H", model: "M" }, a.ctx);
    const quote = await createLocalQuote(a.executor, { organizationId: "org-1", customerId: customer.customerId, vehicleId: vehicle.vehicleId, userId: "u", items: [{ type: "SERVICE", description: "S", quantityThousandths: 1000, unitPriceCents: 100 }] }, a.ctx);
    const approval = await approveLocalQuote(a.executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, a.ctx);
    await applyRemoteChanges(b.executor, "org-1", await outboxAsRemote(a));

    // B moves the OS locally; A (remote) moved it differently from the same starting point.
    await changeLocalWorkOrderStatus(b.executor, { organizationId: "org-1", workOrderId: approval.workOrderId, to: "WAITING_PARTS", userId: "b" }, b.ctx);
    b.db.exec("DELETE FROM sync_outbox");
    await changeLocalWorkOrderStatus(a.executor, { organizationId: "org-1", workOrderId: approval.workOrderId, to: "IN_PROGRESS", userId: "a" }, a.ctx);
    const remote = (await outboxAsRemote(a, 100)).filter((c) => c.eventType === "WorkOrderStatusChanged");

    const result = await applyRemoteChanges(b.executor, "org-1", remote);
    expect(result).toMatchObject({ applied: 0, conflicts: 1 });
    expect(await getLocalWorkOrder(b.executor, "org-1", approval.workOrderId)).toMatchObject({ status: "WAITING_PARTS" });
    const conflicts = await listLocalSyncConflicts(b.executor, "org-1");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ entity_type: "WorkOrder", entity_id: approval.workOrderId, event_type: "WorkOrderStatusChanged", status: "OPEN" });
    expect(JSON.parse(conflicts[0].local_state)).toMatchObject({ status: "WAITING_PARTS" });
  });

  it("pull persists the cursor only after the whole batch is applied", async () => {
    const a = await device("A");
    const b = await device("B");
    await createLocalCustomer(a.executor, { organizationId: "org-1", name: "X" }, a.ctx);
    const changes = await outboxAsRemote(a, 41);
    const calls: number[] = [];
    const transport = { async pull(cursor: number) { calls.push(cursor); return cursor < 41 ? { changes, next_cursor: 41, has_more: false } : { changes: [], next_cursor: 41, has_more: false }; } };

    const r1 = await pullRemoteChanges(b.executor, "org-1", transport);
    expect(r1).toMatchObject({ applied: 1, cursor: 41 });
    expect(b.db.prepare("SELECT value FROM app_settings WHERE key = 'sync_cursor'").get()).toEqual({ value: "41" });
    const r2 = await pullRemoteChanges(b.executor, "org-1", transport);
    expect(r2).toMatchObject({ applied: 0, cursor: 41 });
    expect(calls).toEqual([0, 41]);
  });
});

describe("natureza da peça sobrevive ao pull (CDC art. 21/70)", () => {
  it("propaga nature dos itens e a autorização da venda para as colunas locais da bancada B", async () => {
    const a = await device("A");
    const b = await device("B");
    const customer = await createLocalCustomer(a.executor, { organizationId: "org-1", name: "C" }, a.ctx);
    const product = await createLocalProduct(a.executor, { organizationId: "org-1", sku: "P1", name: "Peca", costCents: 100, priceCents: 200, defaultNature: "USADA" }, a.ctx);
    await createLocalStockMovement(a.executor, { organizationId: "org-1", productId: product.productId, type: "PURCHASE", quantityThousandths: 5_000, unitCostCents: 100, userId: "u" }, a.ctx);
    const sale = await createLocalPartSale(a.executor, {
      organizationId: "org-1", userId: "u", paymentMethod: "PIX", customerId: customer.customerId, partsAuthorization: "Cliente autorizou peça usada",
      items: [{ productId: product.productId, quantityThousandths: 1_000, unitPriceCents: 200, nature: "USADA" }],
    }, a.ctx);

    const result = await applyRemoteChanges(b.executor, "org-1", await outboxAsRemote(a));
    expect(result).toMatchObject({ conflicts: 0, unsupported: 0 });

    expect(b.db.prepare("SELECT parts_authorization FROM part_sales WHERE id = ?").get(sale.saleId)).toEqual({ parts_authorization: "Cliente autorizou peça usada" });
    expect((await listLocalPartSaleItems(b.executor, "org-1", sale.saleId)).length).toBe(1);
    expect(b.db.prepare("SELECT nature FROM part_sale_items WHERE part_sale_id = ?").get(sale.saleId)).toEqual({ nature: "USADA" });
    expect(b.db.prepare("SELECT default_nature FROM products WHERE id = ?").get(product.productId)).toEqual({ default_nature: "USADA" });
  });
});
