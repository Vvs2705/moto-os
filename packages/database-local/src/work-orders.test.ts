import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalChecklistEntry } from "./checklists";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, createLocalWorkOrder, getLocalWorkOrder, listLocalWorkOrderHistory } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Dono" }, { deviceId });
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG" }, { deviceId });
  return { db, executor, deviceId, customerId, vehicleId };
}

describe("local work orders", () => {
  it("recusa OS sem cliente ou com moto de outro cliente", async () => {
    const { executor, deviceId, customerId, vehicleId } = await setup();
    const outro = await createLocalCustomer(executor, { organizationId: "org-1", name: "Outro dono" }, { deviceId });
    const motoDoOutro = await createLocalVehicle(executor, { organizationId: "org-1", customerId: outro.customerId, brand: "Yamaha", model: "Fazer" }, { deviceId });

    // sem cliente não existe OS — é o vínculo que o portal usa para liberar a consulta
    await expect(createLocalWorkOrder(executor, { organizationId: "org-1", customerId: "", vehicleId, entryKm: 100, complaint: null, userId: "user-1" }, { deviceId }))
      .rejects.toThrow(/cliente vinculado/i);

    // moto de terceiro abriria o histórico da pessoa errada no portal
    await expect(createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId: motoDoOutro.vehicleId, entryKm: 100, complaint: null, userId: "user-1" }, { deviceId }))
      .rejects.toThrow(/outro cliente/i);

    // e nada ficou gravado pela metade
    const orders = await executor.select<{ n: number }>("SELECT COUNT(*) AS n FROM work_orders", []);
    expect(orders[0].n).toBe(0);
  });

  it("creates an OPEN work order with device-scoped number, history and outbox event", async () => {
    const { db, executor, deviceId, customerId, vehicleId } = await setup();
    const first = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 12000, complaint: "Barulho", userId: "user-1" }, { deviceId });
    const second = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 12000, userId: "user-1" }, { deviceId });

    const prefix = `OS-${new Date().getUTCFullYear()}-${deviceId.slice(0, 4).toUpperCase()}-`;
    expect(first.number).toBe(`${prefix}000001`);
    expect(second.number).toBe(`${prefix}000002`);
    expect(await getLocalWorkOrder(executor, "org-1", first.workOrderId)).toMatchObject({ status: "OPEN", entry_km: 12000, version: 1 });
    expect(await listLocalWorkOrderHistory(executor, "org-1", first.workOrderId)).toMatchObject([{ from_status: null, to_status: "OPEN" }]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(first.workOrderId)).toEqual({ event_type: "WorkOrderCreated" });
  });

  it("applies only domain-valid transitions and records history atomically", async () => {
    const { db, executor, deviceId, customerId, vehicleId } = await setup();
    const { workOrderId } = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "user-1" }, { deviceId });

    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "DIAGNOSIS", userId: "user-1", note: "Iniciando" }, { deviceId });
    expect(await getLocalWorkOrder(executor, "org-1", workOrderId)).toMatchObject({ status: "DIAGNOSIS", version: 2 });
    expect(await listLocalWorkOrderHistory(executor, "org-1", workOrderId)).toMatchObject([
      { from_status: null, to_status: "OPEN" },
      { from_status: "OPEN", to_status: "DIAGNOSIS", note: "Iniciando" },
    ]);

    await expect(changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "DELIVERED", userId: "user-1" }, { deviceId })).rejects.toThrow(/Invalid work order transition/);
    expect(await getLocalWorkOrder(executor, "org-1", workOrderId)).toMatchObject({ status: "DIAGNOSIS", version: 2 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'WorkOrderStatusChanged'").get()).toEqual({ n: 1 });
  });

  it("refuses to touch a work order from another organization", async () => {
    const { executor, deviceId, customerId, vehicleId } = await setup();
    const { workOrderId } = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "user-1" }, { deviceId });
    await expect(changeLocalWorkOrderStatus(executor, { organizationId: "org-2", workOrderId, to: "DIAGNOSIS", userId: "u" }, { deviceId })).rejects.toThrow(/não encontrada/);
  });
});

describe("local checklist", () => {
  it("stores the checklist payload as an immutable event with outbox", async () => {
    const { db, executor, deviceId, customerId, vehicleId } = await setup();
    const { workOrderId } = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "user-1" }, { deviceId });
    const { checklistEntryId } = await createLocalChecklistEntry(executor, { organizationId: "org-1", workOrderId, userId: "user-1", payload: { farol: "ok", pneus: "gasto" }, signedName: "Dono" }, { deviceId });

    const row = db.prepare("SELECT payload, signed_name, sync_status FROM checklist_entries WHERE id = ?").get(checklistEntryId) as { payload: string; signed_name: string; sync_status: string };
    expect(JSON.parse(row.payload)).toEqual({ farol: "ok", pneus: "gasto" });
    expect(row).toMatchObject({ signed_name: "Dono", sync_status: "PENDING" });
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(checklistEntryId)).toEqual({ event_type: "ChecklistCompleted" });
  });
});
