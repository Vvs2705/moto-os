import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { applyRemoteChanges } from "./apply-remote";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, createLocalWorkOrder, getLocalWorkOrder, listLocalWorkOrderHistory, reopenLocalWorkOrder } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "B", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "H", model: "CG" }, ctx);
  const { workOrderId } = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "u" }, ctx);
  return { db, executor, ctx, workOrderId };
}

async function driveTo(executor: Awaited<ReturnType<typeof setup>>["executor"], workOrderId: string, ctx: { deviceId: string }, statuses: string[]) {
  for (const to of statuses) {
    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: to as never, userId: "u" }, ctx);
  }
}

describe("work order reopen", () => {
  it("reopens a DELIVERED work order back to IN_PROGRESS with mandatory reason, history, audit and outbox event", async () => {
    const { db, executor, ctx, workOrderId } = await setup();
    await driveTo(executor, workOrderId, ctx, ["DIAGNOSIS", "QUOTE", "WAITING_APPROVAL", "APPROVED", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED", "READY", "DELIVERED"]);

    const result = await reopenLocalWorkOrder(executor, { organizationId: "org-1", workOrderId, userId: "u", reason: "Cliente voltou com o mesmo barulho" }, ctx);

    expect(await getLocalWorkOrder(executor, "org-1", workOrderId)).toMatchObject({ status: "IN_PROGRESS" });
    const history = await listLocalWorkOrderHistory(executor, "org-1", workOrderId);
    expect(history.at(-1)).toMatchObject({ from_status: "DELIVERED", to_status: "IN_PROGRESS", note: "Reabertura: Cliente voltou com o mesmo barulho" });
    expect(db.prepare("SELECT action FROM audit_logs WHERE entity_id = ?").all(workOrderId).map((r) => (r as { action: string }).action)).toContain("work_order.reopen");
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE id = ?").get(result.outboxEventId)).toEqual({ event_type: "WorkOrderReopened" });
  });

  it("refuses reopening without a real reason or from a non-final status", async () => {
    const { executor, ctx, workOrderId } = await setup();
    await expect(reopenLocalWorkOrder(executor, { organizationId: "org-1", workOrderId, userId: "u", reason: "ok" }, ctx)).rejects.toThrow(/finalizada/i);
    await driveTo(executor, workOrderId, ctx, ["DIAGNOSIS", "QUOTE", "WAITING_APPROVAL", "APPROVED", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED"]);
    await expect(reopenLocalWorkOrder(executor, { organizationId: "org-1", workOrderId, userId: "u", reason: "  " }, ctx)).rejects.toThrow(/motivo/i);
    await expect(reopenLocalWorkOrder(executor, { organizationId: "org-1", workOrderId, userId: "u", reason: "abc" }, ctx)).rejects.toThrow(/motivo/i);
  });

  it("replays a remote reopen on another device and conflicts when local status diverged", async () => {
    const a = await setup();
    await driveTo(a.executor, a.workOrderId, a.ctx, ["DIAGNOSIS", "QUOTE", "WAITING_APPROVAL", "APPROVED", "IN_PROGRESS", "QUALITY_CHECK", "COMPLETED"]);
    const events = a.db.prepare("SELECT id, device_id, event_type, entity_type, entity_id, operation, payload, created_at FROM sync_outbox ORDER BY created_at, rowid").all() as Record<string, string>[];
    const asChange = (row: Record<string, string>, sequence: number) => ({ sequence, id: row.id, deviceId: row.device_id, eventType: row.event_type, entityType: row.entity_type, entityId: row.entity_id, operation: row.operation, payload: JSON.parse(row.payload), createdAt: row.created_at });

    const b = await setup();
    b.db.exec("DELETE FROM sync_outbox");
    b.db.exec("DELETE FROM work_order_status_history; DELETE FROM work_orders; DELETE FROM vehicles; DELETE FROM customers");
    await applyRemoteChanges(b.executor, "org-1", events.map((e, i) => asChange(e, i + 1)));
    expect(await getLocalWorkOrder(b.executor, "org-1", a.workOrderId)).toMatchObject({ status: "COMPLETED" });

    await reopenLocalWorkOrder(a.executor, { organizationId: "org-1", workOrderId: a.workOrderId, userId: "u", reason: "garantia do serviço" }, a.ctx);
    const reopenEvent = a.db.prepare("SELECT id, device_id, event_type, entity_type, entity_id, operation, payload, created_at FROM sync_outbox WHERE event_type = 'WorkOrderReopened'").get() as Record<string, string>;

    const ok = await applyRemoteChanges(b.executor, "org-1", [asChange(reopenEvent, 100)]);
    expect(ok).toMatchObject({ applied: 1, conflicts: 0 });
    expect(await getLocalWorkOrder(b.executor, "org-1", a.workOrderId)).toMatchObject({ status: "IN_PROGRESS" });

    // local moved forward meanwhile -> replaying the same reopen again with stale "from" conflicts
    const again = await applyRemoteChanges(b.executor, "org-1", [{ ...asChange(reopenEvent, 101), id: globalThis.crypto.randomUUID() }]);
    expect(again).toMatchObject({ applied: 0, conflicts: 1 });
  });
});
